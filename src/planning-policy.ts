import type { captureContext } from '@code-agent/worker-runtime';
import type { PlanningRequestV2 } from './contracts.js';
import { PlanningDraftSchema, PlanningError, type PlanningDraft } from './planning-schema.js';

type Documents = ReturnType<typeof captureContext>['documents'];
function fail(code: ConstructorParameters<typeof PlanningError>[0]): never { throw new PlanningError(code); }
const unique = (values: string[]) => new Set(values).size === values.length;
const sameSet = (left: string[], right: string[]) => unique(left) && unique(right) && left.length === right.length && left.every(value => right.includes(value));
const lines = (text: string) => text.replace(/\r\n?/g, '\n').split('\n');

export function missingInputs(request: PlanningRequestV2, documents: Documents): string[] {
  const required = request.phase === 'requirements' ? [] : request.phase === 'design' ? ['requirements'] : ['requirements', 'design'];
  for (const doc of documents) {
    if (!required.includes(doc.kind) || !doc.path.startsWith('.worker-context/') || !doc.path.endsWith('.draft.json')) continue;
    let raw: unknown;
    try { raw = JSON.parse(doc.text); } catch { fail('planning-reference-invalid'); }
    const previous = PlanningDraftSchema.safeParse(raw);
    if (!previous.success || previous.data.phase !== doc.kind || previous.data.status !== 'ready') fail('planning-reference-invalid');
  }
  return required.filter(kind => !documents.some(doc => doc.kind === kind && doc.text.trim()));
}
export function readinessDraft(request: PlanningRequestV2, documents: Documents): PlanningDraft {
  return { schema: 'agent-planning.draft', schemaVersion: 2, phase: request.phase,
    status: 'needs-context', questions: missingInputs(request, documents).map((kind, index) => ({
      id: 'Q-' + (index + 1), question: kind + ' 자료를 제공해 주세요.', reason: '이 단계의 선행 산출물이 없습니다.',
    })), assumptions: [], requirements: [], decisions: [], plan: null, testCases: [] };
}

/** 형식·인용·연결을 검사한다. 업무 의미의 완전성이나 승인 여부를 판정하지 않는다. */
export function evaluateDraft(request: PlanningRequestV2, value: unknown, documents: Documents): PlanningDraft {
  const parsed = PlanningDraftSchema.safeParse(value);
  if (!parsed.success) fail('planning-draft-invalid');
  const draft = parsed.data;
  if (draft.phase !== request.phase || (draft.status === 'ready' ? draft.questions.length > 0 : !draft.questions.length) ||
      (draft.status === 'ready' && missingInputs(request, documents).length) ||
      !unique(draft.questions.map(item => item.id))) fail('planning-draft-invalid');
  const requirements = draft.requirements.map(item => item.id);
  const acceptance = draft.requirements.flatMap(item => item.acceptance.map(ac => ac.id));
  if (!unique(requirements) || !unique(acceptance) || !unique(draft.decisions.map(item => item.id)) ||
      !unique(draft.testCases.map(item => item.id))) fail('planning-reference-invalid');
  const reference = (values: string[], allowed: string[]) => {
    if (!unique(values) || values.some(value => !allowed.includes(value))) fail('planning-reference-invalid');
  };
  const citation = (entry: { artifactId: string; startLine: number; endLine: number; quote: string }) => {
    const document = documents.find(item => item.id === entry.artifactId);
    if (!document || entry.startLine > entry.endLine) fail('planning-evidence-mismatch');
    const source = lines(document.text);
    if (entry.endLine > source.length || source.slice(entry.startLine - 1, entry.endLine).join('\n') !== entry.quote) fail('planning-evidence-mismatch');
  };
  // 앞 단계가 발행한 구조화 초안이 있으면 확정된 R/AC와 설계를 다시 만들지 못하게 한다.
  for (const document of documents.filter(item => item.kind === 'requirements' || item.kind === 'design')) {
    let value: unknown;
    try { value = JSON.parse(document.text); } catch { continue; }
    if (!value || typeof value !== 'object' || !('schema' in value) || value.schema !== 'agent-planning.draft') continue;
    const previous = PlanningDraftSchema.safeParse(value);
    if (!previous.success || previous.data.phase !== document.kind || previous.data.status !== 'ready') fail('planning-reference-invalid');
    if (request.phase !== 'requirements' && (draft.status === 'ready' || draft.requirements.length) &&
        JSON.stringify(previous.data.requirements) !== JSON.stringify(draft.requirements)) fail('planning-reference-invalid');
    if (request.phase === 'plan' && document.kind === 'design' && (draft.status === 'ready' || draft.decisions.length) &&
        JSON.stringify(previous.data.decisions) !== JSON.stringify(draft.decisions)) fail('planning-reference-invalid');
    if (draft.status === 'ready' && previous.data.assumptions.some(item => !draft.assumptions.includes(item))) fail('planning-coverage-missing');
    if (request.phase !== 'requirements' && draft.status === 'ready' && previous.data.documentation) {
      if (JSON.stringify(previous.data.documentation.requirements) !== JSON.stringify(draft.documentation?.requirements) ||
          (request.phase === 'plan' && document.kind === 'design' &&
           JSON.stringify(previous.data.documentation.design) !== JSON.stringify(draft.documentation?.design))) fail('planning-reference-invalid');
    }
  }
  const covered = new Uint8Array(request.sourceRequest.length);
  for (const item of draft.requirements) {
    for (const ac of item.acceptance) if (!ac.id.startsWith('AC-' + item.id + '-')) fail('planning-reference-invalid');
    for (const quote of item.sourceQuotes) {
      if (!request.sourceRequest.includes(quote)) fail('planning-evidence-mismatch');
      for (let offset = request.sourceRequest.indexOf(quote); offset >= 0; offset = request.sourceRequest.indexOf(quote, offset + 1)) {
        covered.fill(1, offset, offset + quote.length);
      }
    }
  }
  for (const decision of draft.decisions) {
    reference(decision.requirements, requirements);
    decision.evidence.forEach(citation);
  }
  const documentation = draft.documentation;
  if (documentation) {
    reference(documentation.requirements.map(item => item.requirement), requirements);
    if (draft.status === 'ready' && !sameSet(documentation.requirements.map(item => item.requirement), requirements)) fail('planning-coverage-missing');
    const design = documentation.design;
    if (request.phase === 'requirements' ? design !== null : draft.status === 'ready' && design === null) fail('planning-draft-invalid');
    if (design) {
      reference(design.functions.map(item => item.requirement), requirements);
      if (draft.status === 'ready' && !sameSet(design.functions.map(item => item.requirement), requirements)) fail('planning-coverage-missing');
      for (const entry of [...design.components, ...design.flow, ...design.api, ...design.data]) {
        entry.evidence.forEach(citation);
        if (/^해당\s*없음/.test(entry.text) && !/^해당\s*없음\s*[—–-]\s*\S/.test(entry.text)) fail('planning-coverage-missing');
      }
      for (const [kind, group] of [['rules', design.rules], ['exceptions', design.exceptions]] as const) {
        if ((group.items.length === 0) !== (group.none !== null) || !unique(group.items.map(item => item.id))) fail('planning-reference-invalid');
        group.none?.evidence.forEach(citation);
        for (const item of group.items) {
          if (kind === 'rules' && !/^BR-[1-9]\d*$/.test(item.id)) fail('planning-reference-invalid');
          reference(item.requirements, requirements); item.evidence.forEach(citation);
        }
      }
    }
    if (documentation.reproduction) {
      const repro = documentation.reproduction;
      if (request.phase !== 'plan' || (repro.mode === 'log') !== (repro.reason !== null)) fail('planning-draft-invalid');
      reference(repro.testCases, draft.testCases.map(item => item.id));
    }
  }
  if (request.phase === 'requirements' && (draft.decisions.length || draft.plan || draft.testCases.length) ||
      request.phase === 'design' && (draft.plan || draft.testCases.length)) fail('planning-draft-invalid');
  const plan = draft.plan;
  if (!plan && draft.testCases.length) fail('planning-reference-invalid');
  if (plan) {
    const files = plan.files.map(item => item.path);
    const tasks = plan.tasks.map(item => item.id);
    const stages = plan.sequence.map(item => item.step);
    if (!unique(files.map(path => path.toLowerCase())) || !unique(tasks) || !unique(stages)) fail('planning-reference-invalid');
    for (const file of plan.files) {
      reference(file.requirements, requirements);
      if ((file.operation === 'move') !== (file.from !== null) || file.from?.toLowerCase() === file.path.toLowerCase() ||
          (file.from !== null && files.some(path => path.toLowerCase() === file.from!.toLowerCase()))) fail('planning-reference-invalid');
    }
    if (!unique(plan.files.flatMap(file => file.from === null ? [] : [file.from.toLowerCase()]))) fail('planning-reference-invalid');
    if (!sameSet(stages, [...new Set(plan.files.map(file => file.stage))])) fail('planning-reference-invalid');
    for (const task of plan.tasks) {
      reference(task.requirements, requirements); reference(task.files, files);
      reference(task.acceptance, acceptance); reference(task.dependsOn, tasks);
      for (const path of task.files) {
        const file = plan.files.find(item => item.path === path)!;
        if (file.stage !== task.stage || file.requirements.some(id => !task.requirements.includes(id))) fail('planning-reference-invalid');
      }
      if (task.acceptance.some(id => !task.requirements.includes(/^AC-(R\d+)-/.exec(id)![1]))) fail('planning-reference-invalid');
      for (const dependency of task.dependsOn) {
        if (dependency === task.id || stages.indexOf(plan.tasks.find(item => item.id === dependency)!.stage) > stages.indexOf(task.stage)) fail('planning-reference-invalid');
      }
    }
    const visiting = new Set<string>(), visited = new Set<string>();
    const visit = (id: string) => {
      if (visiting.has(id)) fail('planning-reference-invalid');
      if (visited.has(id)) return;
      visiting.add(id); plan.tasks.find(item => item.id === id)!.dependsOn.forEach(visit);
      visiting.delete(id); visited.add(id);
    };
    tasks.forEach(visit);
    // 독립 발행과 달리 호출자의 실행 순서와 파일 소유 조건이 있는 배정이다.
    if (draft.status === 'ready' && documents.some(doc => doc.kind === 'contract' && doc.path === '.worker-context/context.json')) {
      const owners = new Set<string>();
      let lastStage = -1;
      for (const [index, task] of plan.tasks.entries()) {
        const stage = stages.indexOf(task.stage);
        if (stage < lastStage) throw new PlanningError('planning-reference-invalid', { kind: 'stage-order', taskId: task.id });
        if (task.dependsOn.some(id => tasks.indexOf(id) >= index)) {
          throw new PlanningError('planning-reference-invalid', { kind: 'dependency-order', taskId: task.id });
        }
        lastStage = stage;
        for (const path of task.files) {
          if (owners.has(path)) throw new PlanningError('planning-reference-invalid', { kind: 'duplicate-owner', taskId: task.id });
          owners.add(path);
        }
        for (const key of task.requirements) {
          if (!plan.files.some(file => task.files.includes(file.path) && file.requirements.includes(key)) ||
              !task.acceptance.some(id => id.startsWith('AC-' + key + '-'))) {
            throw new PlanningError('planning-coverage-missing', { kind: 'task-coverage', taskId: task.id });
          }
        }
      }
    }
    for (const tc of draft.testCases) {
      reference(tc.acceptance, acceptance); reference(tc.tasks, tasks);
      if (tc.acceptance.some(id => !tc.tasks.some(task => plan.tasks.find(item => item.id === task)!.acceptance.includes(id)))) fail('planning-reference-invalid');
    }
    if (!sameSet(plan.preserve.map(item => item.item), request.scope.preserve)) fail('planning-coverage-missing');
  }
  if (draft.status === 'ready') {
    if (!requirements.length || request.sourceRequest.includes('\0') ||
        request.sourceRequest.split('').some((character, index) => /\S/.test(character) && !covered[index])) fail('planning-coverage-missing');
    if (request.phase !== 'requirements' && requirements.some(id => !draft.decisions.some(decision => decision.requirements.includes(id)))) fail('planning-coverage-missing');
    if (request.phase === 'plan') {
      if (!plan || acceptance.some(id => !plan.tasks.some(task => task.acceptance.includes(id)) || !draft.testCases.some(tc => tc.acceptance.includes(id))) ||
          plan.files.some(file => !plan.tasks.some(task => task.files.includes(file.path))) ||
          plan.tasks.some(task => task.acceptance.some(id => !draft.testCases.some(tc => tc.tasks.includes(task.id) && tc.acceptance.includes(id))))) fail('planning-coverage-missing');
    }
  }
  return draft;
}

/** 연결을 열람하기 위한 파생 정보다. 의미상 충분성은 검토자가 확인한다. */
export function traceOf(draft: PlanningDraft) {
  return draft.requirements.map(requirement => ({
    requirement: requirement.id, sourceQuotes: requirement.sourceQuotes,
    acceptance: requirement.acceptance.map(ac => ({
      id: ac.id, expected: ac.then,
      tasks: draft.plan?.tasks.filter(task => task.acceptance.includes(ac.id)).map(task => ({
        id: task.id, tests: draft.testCases.filter(tc => tc.tasks.includes(task.id) && tc.acceptance.includes(ac.id))
          .map(tc => ({ id: tc.id, category: tc.category })),
      })) ?? [],
    })),
  }));
}
