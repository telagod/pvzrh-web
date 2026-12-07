export function getFeedbackUrl(context: string): string {
  const url = new URL('https://github.com/telagod/pvzrh-web/issues/new');
  url.searchParams.set('body', [
    '## 问题或建议',
    '',
    '## 出现位置',
    context,
    '## 复现步骤（如有）',
    '',
  ].join('\n\n'));
  return url.href;
}
