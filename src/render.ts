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
  if (draft.requirements.length) {
    result.push({ id: 'requirements', kind: 'requirements', file: '01-requirements.md', content:
      '# 요구사항\n\n' + notice + '\n## 범위\n\n' + list(request.scope.include) + '\n\n## 제외\n\n' + list(request.scope.exclude) +
      '\n\n## 보존 조건\n\n' + list(request.scope.preserve) + '\n\n' + draft.requirements.map(item =>
        `## ${item.id} · ${inline(item.title)}\n\n${inline(item.description)}\n\n` +
        item.sourceQuotes.flatMap(quote => quote.split(/\r\n?|\n/).filter(line => /\S/.test(line)).map(line => `근거: "${line}"`)).join('\n') + '\n' +
        item.acceptance.map(ac => `\n- ${ac.id}: ${inline(ac.given)} / ${inline(ac.when)} / ${inline(ac.then)}`).join('')).join('\n\n') +
      '\n\n## 가정\n\n' + list(draft.assumptions) + '\n\n## 질문\n\n' + list(draft.questions.map(q => `${q.id}: ${q.question} — ${q.reason}`)) + '\n' });
  }
  if (draft.decisions.length) {
    result.push({ id: 'design', kind: 'design', file: '03-design.md', content:
      '# 설계\n\n' + notice + '\n' + draft.decisions.map(item => `## ${item.id} · ${item.requirements.join(', ')}\n\n` +
        inline(item.decision) + '\n\n### 대안\n\n' + list(item.alternatives) + '\n\n### 근거\n\n' +
        list(item.evidence.map(c => `${c.artifactId}:${c.startLine}-${c.endLine} — ${c.quote}`)) + '\n\n### 위험\n\n' + list(item.risks) +
        '\n\n### 검증 방향\n\n' + list(item.verification)).join('\n\n') + '\n\n## 가정\n\n' + list(draft.assumptions) + '\n' });
    result.push({ id: 'functional', kind: 'design', file: '04-functional.md', content:
      '# 기능 정의\n\n' + notice + '\n## 수락 기준\n\n| 기준 | 선행 상태 | 동작 | 관측 결과 |\n|---|---|---|---|\n' +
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
        `- 선행 조건: ${inline(tc.preconditions)}\n- 명령: ${inline(tc.command)}\n- 실행 결과: NOT_RUN — 실행할 검증의 계획이다.\n`).join('\n') });
  }
  return result;
}
