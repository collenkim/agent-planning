import type { PlanningDraft } from './planning-schema.js';

type Requirement = PlanningDraft['requirements'][number];
type Category = PlanningDraft['testCases'][number]['category'];
type Check = { category: Category; label: string; matches: (context: string, outcome: string) => boolean };
const denied = /거부|거절|금지|불가|차단|실패|오류|예외|허용하지|허용되지|권한\s*없|\b(?:denied|reject\w*|forbidden|fail\w*|error|403)\b/i;
const unauthorized = /타인|다른\s*사용자|비소유|비관리자|본인|소유자|관리자|권한|미인증|인증되지|403|forbidden|unauthori[sz]ed/i;
const preserved = /유지|보존|불변|그대로|변경\s*(?:없|되지\s*않|하지\s*않)|바뀌지\s*않|unchanged|preserv\w*/i;
const boundary = /이상|이하|초과|미만|최대|최소|한도|경계|\b(?:limit|minimum|maximum|boundary)\b/i;
const regression = /회귀|하위\s*호환|기존.{0,25}(?:유지|보존|호환)|regression|backward compatible/i;
const normal = /정상|성공|허용|가능|반환|저장|생성|전송|출력|success|allow\w*/i;

// 원문에 명시된 단서만 확인한다. 질문은 검토 보조 자료이며 판정을 변경하지 않는다.
function checks(clause: string): Check[] {
  const result: Check[] = [];
  const restricted = /본인만|소유자만|관리자만|만\s*(?:가능|허용)|\bonly\b/i.test(clause);
  const failure = denied.test(clause);
  if (restricted || (failure && !preserved.test(clause))) result.push({
    category: 'failure', label: restricted ? '권한이 없는 요청의 거부' : '실패·예외 시 처리',
    matches: (context, outcome) => restricted
      ? unauthorized.test(context + ' ' + outcome) && denied.test(outcome)
      : denied.test(outcome) || (denied.test(context) && preserved.test(outcome)),
  });
  if (preserved.test(clause)) {
    const before = clause.split(preserved)[0].trim();
    const subject = before.match(/([가-힣A-Za-z0-9_]+)$/)?.[1].replace(/(?:을|를|이|가|은|는)$/, '') ?? '';
    result.push({
      category: failure ? 'failure' : 'regression', label: (subject || '기존 값') + ' 유지',
      matches: (context, outcome) => preserved.test(outcome) && (!subject || outcome.includes(subject)) &&
        (!failure || denied.test(context + ' ' + outcome)),
    });
  }
  if (boundary.test(clause)) {
    const values = clause.match(/\d+(?:\.\d+)?/g) ?? [];
    const upper = /최대|이하|초과|maximum/i, lower = /최소|이상|미만|minimum/i;
    result.push({ category: 'boundary', label: '한도와 경계값', matches: (context, outcome) => {
      const text = context + ' ' + outcome;
      const numbers: string[] = text.match(/\d+(?:\.\d+)?/g) ?? [];
      if (upper.test(clause) && lower.test(text) && !upper.test(text)) return false;
      if (lower.test(clause) && upper.test(text) && !lower.test(text)) return false;
      return values.length ? values.every(value => numbers.includes(value)) : boundary.test(text);
    } });
  }
  if (regression.test(clause) && !preserved.test(clause))
    result.push({ category: 'regression', label: '기존 동작 호환', matches: (context, outcome) =>
      regression.test(context + ' ' + outcome) || preserved.test(outcome) });
  if (!failure && normal.test(clause)) {
    const action = clause.match(/취소|저장|생성|전송|출력|삭제|수정|조회|등록/)?.[0];
    result.push({ category: 'normal', label: '정상 처리', matches: (context, outcome) =>
      !denied.test(context + ' ' + outcome) && (!action || (context + ' ' + outcome).includes(action)) });
  }
  return result;
}

function linked(draft: PlanningDraft, requirement: Requirement, check: Check) {
  const criteria = requirement.acceptance.filter(ac => check.matches(ac.given + ' ' + ac.when, ac.then));
  const ids = criteria.map(ac => ac.id);
  const found = draft.testCases.some(tc => tc.category === check.category &&
    check.matches(tc.preconditions + ' ' + tc.action, tc.expected) &&
    tc.acceptance.some(id => ids.includes(id) && draft.plan?.tasks.some(task =>
      tc.tasks.includes(task.id) && task.requirements.includes(requirement.id) && task.acceptance.includes(id))));
  return { ids, found };
}

export function coverageQuestions(draft: PlanningDraft) {
  const reviewQuestions: { requirement: string; quoteIndex: number; clause: string; category: Category;
    criterionIds: string[]; missing: 'acceptance' | 'test'; question: string }[] = [];
  if (draft.status !== 'ready') return { reviewQuestions, reviewQuestionsTruncated: false };
  for (const requirement of draft.requirements) {
    const seen = new Set<string>();
    for (const [quoteIndex, source] of requirement.sourceQuotes.entries()) {
      for (const part of source.split(/[,;\n。]|\.(?!\d)/)) {
        const clause = part.trim();
        if (!clause || seen.has(clause)) continue;
        seen.add(clause);
        for (const check of checks(clause)) {
          const { ids, found } = linked(draft, requirement, check);
          if (ids.length && (draft.phase !== 'plan' || found)) continue;
          if (reviewQuestions.length === 64) return { reviewQuestions, reviewQuestionsTruncated: true };
          reviewQuestions.push({ requirement: requirement.id, quoteIndex, clause: clause.slice(0, 240),
            category: check.category, criterionIds: ids, missing: ids.length ? 'test' : 'acceptance',
            question: check.label + (ids.length ? ' 조건을 어떤 연결된 테스트에서 확인하나요?' : ' 조건을 어느 수락 기준에서 확인하나요?') });
        }
      }
    }
  }
  return { reviewQuestions, reviewQuestionsTruncated: false };
}
