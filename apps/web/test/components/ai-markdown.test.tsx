import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AiMarkdown } from '@colanode/ui/components/ai/ai-markdown';

describe('components/AiMarkdown', () => {
  it('renders headings, bold, inline code, lists, and code blocks safely', () => {
    const markdown = [
      '# Summary',
      '',
      'Use **strict** mode with `npm test`.',
      '',
      '- First item',
      '- Second item',
      '',
      '1. Step one',
      '2. Step two',
      '',
      '```bash',
      'echo ok',
      '```',
    ].join('\n');

    const { container } = render(<AiMarkdown content={markdown} />);

    expect(screen.getByText('Summary').tagName).toBe('H3');
    expect(screen.getByText('strict').tagName).toBe('STRONG');
    expect(screen.getByText('npm test').tagName).toBe('CODE');
    expect(screen.getByText('First item').tagName).toBe('LI');
    expect(screen.getByText('Step two').tagName).toBe('LI');
    expect(container.querySelector('pre code')?.textContent).toBe('echo ok');
  });

  it('escapes raw HTML and script tags as plain text without injection', () => {
    const malicious =
      'Safe text <script>window.__xss=1</script> <img src=x onerror=alert(1)>';
    const { container } = render(<AiMarkdown content={malicious} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/<script>window\.__xss=1<\/script>/)).toBeInTheDocument();
  });
});
