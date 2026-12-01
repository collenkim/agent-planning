import type { PlanningRequestV2, Artifact } from './contracts.js';
import type { PlanningDraft } from './planning-schema.js';

export interface PlanningDocument { id: string; kind: Artifact['kind']; file: string; content: string; }
const inline = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/\|/g, '&#124;').replace(/\r\n?|\n/g, '<br>').replace(/([`*_[\]\\])/g, '\\$1');
const list = (items: string[]) => (items.length ? items : ['없음']).map(item => '- ' + inline(item)).join('\n');
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
export function renderDocuments(request: PlanningRequestV2, draft: PlanningDraft): PlanningDocument[] {
  const result: PlanningDocument[] = [{ id: 'draft', kind: request.phase, file: 'draft.json', content: json(draft) }];
  const notice = `상태: ${draft.status}. 워커 산출물이며 승인·검증 성공·단계 완료가 아니다.\n`;
  const references = (evidence: PlanningDraft['decisions'][number]['evidence']) => evidence.map(entry => {
    const artifact = request.artifacts.find(item => item.id === entry.artifactId);
    if (!artifact) throw new Error('문서 근거가 입력에 없습니다.');
    return artifact.projectId === request.projectId ? `${artifact.path}:${entry.startLine}` : `${entry.artifactId} (${artifact.projectId}, ${entry.startLine}행)`;
  }).join(', ');
  const statementList = (items: { text: string; evidence: PlanningDraft['decisions'][number]['evidence'] }[]) =>
    items.map(item => '- ' + inline(item.text) + ' (근거: ' + references(item.evidence) + ')').join('\n');
  if (draft.requirements.length) {
    result.push({ id: 'requirements', kind: 'requirements', file: '01-requirements.md', content:
      '# 요구사항\n\n' + notice + '\n## 범위\n\n' + list(request.scope.include) + '\n\n## 제외\n\n' + list(request.scope.exclude) +
      '\n\n## 보존 조건\n\n' + list(request.scope.preserve) + '\n\n' + draft.requirements.map(item =>
        `## ${item.id} · ${inline(item.title)}\n\n${inline(item.description)}\n\n` +
        (draft.documentation?.requirements.filter(detail => detail.requirement === item.id).map(detail =>
          `- 데이터: ${inline(detail.data)}\n- 접점: ${inline(detail.interfaces)}\n- 기존 코드: ${inline(detail.existingCode)}\n\n`).join('') ?? '') +
        item.sourceQuotes.flatMap(quote => quote.split(/\r\n?|\n/).filter(line => /\S/.test(line)).map(line => `근거: "${line}"`)).join('\n') + '\n' +
        item.acceptance.map(ac => `\n- ${ac.id}: ${inline(ac.given)} / ${inline(ac.when)} / ${inline(ac.then)}`).join('')).join('\n\n') +
      '\n\n## 가정\n\n' + list(draft.assumptions) + '\n\n## 질문\n\n' + list(draft.questions.map(q => `${q.id}: ${q.question} — ${q.reason}`)) + '\n' });
  }
  if (draft.decisions.length) {
    const design = draft.documentation?.design;
    result.push({ id: 'design', kind: 'design', file: '03-design.md', content:
      '# 설계\n\n' + notice + '\n' + (design ?
        '## 구성 요소\n\n' + statementList(design.components) + '\n\n## 처리 흐름\n\n' + statementList(design.flow) +
        '\n\n## API\n\n' + statementList(design.api) + '\n\n## 데이터\n\n' + statementList(design.data) + '\n\n## 설계 결정\n\n' : '') +
      draft.decisions.map(item => `${design ? '###' : '##'} ${item.id} · ${item.requirements.join(', ')}\n\n` +
        inline(item.decision) + '\n\n### 대안\n\n' + list(item.alternatives) + '\n\n### 근거\n\n' +
        list(item.evidence.map(c => `${c.artifactId}:${c.startLine}-${c.endLine} — ${c.quote}`)) + '\n\n### 위험\n\n' + list(item.risks) +
        '\n\n### 검증 방향\n\n' + list(item.verification)).join('\n\n') + '\n\n## 가정\n\n' + list(draft.assumptions) + '\n' });
    result.push({ id: 'functional', kind: 'design', file: '04-functional.md', content:
      '# 기능 정의\n\n' + notice + (design ? '\n## 기능 정의\n\n' + design.functions.map(item =>
        `- ${item.requirement}: 입력 ${inline(item.input)} → 처리 ${inline(item.processing)} → 출력 ${inline(item.output)}`).join('\n') +
        '\n\n' + ([['업무 규칙', design.rules], ['예외', design.exceptions]] as const).map(([heading, group]) =>
          `## ${heading}\n\n` + (group.none ? statementList([group.none]) : group.items.map(item =>
            `- ${item.id}: ${item.requirements.join(', ')} — ${inline(item.condition)} → ${inline(item.outcome)} (근거: ${references(item.evidence)})`).join('\n'))).join('\n\n') + '\n' : '') +
      '\n## 수락 기준\n\n| 기준 | 선행 상태 | 동작 | 관측 결과 |\n|---|---|---|---|\n' +
      draft.requirements.flatMap(item => item.acceptance.map(ac => `| ${ac.id} | ${inline(ac.given)} | ${inline(ac.when)} | ${inline(ac.then)} |`)).join('\n') + '\n' });
  }
  if (draft.plan) {
    const { domain, files, ...plan } = draft.plan;
    result.push({ id: 'plan', kind: 'plan', file: 'plan.json', content: json({
      ...(domain ? { domainName: domain.name, domainLabel: domain.label, domainRoot: domain.root, domainDirName: domain.directory } : {}),
      ...plan, files: files.map(({ from, ...file }) => ({ ...file, ...(from === null ? {} : { from }) })),
      openQuestions: draft.questions.map(q => `${q.id}: ${q.question}`),
    }) });
    result.push({ id: 'test-spec', kind: 'test-spec', file: '07-test-spec.md', content:
      '# 테스트 명세\n\n' + notice + '\n## 테스트 케이스\n\n| TC | 수준 | 대상 AC | 케이스 | 기대 결과 |\n|---|---|---|---|---|\n' +
      draft.testCases.map(tc => `| ${tc.id} | ${tc.level} | ${tc.acceptance.join(', ')} | ${inline(tc.action)} | ${inline(tc.expected)} |`).join('\n') +
      '\n\n## 실행 계획\n\n' + draft.testCases.map(tc => `### ${tc.id}\n\n- 작업: ${tc.tasks.join(', ')}\n- 분류: ${tc.category}\n` +
        `- 선행 조건: ${inline(tc.preconditions)}\n- 명령: ${inline(tc.command)}\n- 실행 결과: NOT_RUN — 실행할 검증의 계획이다.\n`).join('\n') +
      (draft.documentation?.reproduction ? '\n## 재현\n\n' +
        (draft.documentation.reproduction.mode === 'log' ? `- 방식: 로그 근거 — ${inline(draft.documentation.reproduction.reason!)}\n` : '') +
        list(draft.documentation.reproduction.testCases) + '\n' : '') });
  }
  return result;
}

/** 해당 배정이 소유한 문서만 제공한다. 선행 요구·영향·설계 문서를 다음 단계가 덮어쓰지 않는다. */
export function renderWorkDocuments(request: PlanningRequestV2, draft: PlanningDraft) {
  const files = { requirements: ['01-requirements.md'], design: ['03-design.md', '04-functional.md'], plan: ['plan.json', '07-test-spec.md'] };
  return { schema: 'agent-planning.work-documents' as const, schemaVersion: 1 as const, phase: request.phase, status: draft.status,
    documents: draft.status === 'ready' ? renderDocuments(request, draft).filter(item => files[request.phase].includes(item.file))
      .map(({ file, content }) => ({ file, content })) : [] };
}
