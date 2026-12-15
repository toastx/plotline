import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Markdown, plainMarkdown } from './markdown.tsx';

const html = (s: string) => renderToStaticMarkup(<Markdown source={s} />);

test('raw HTML is escaped, never rendered', () => {
    expect(html('<script>alert(1)</script> <b>x</b>')).not.toContain('<script');
    expect(html('<img src=x onerror=alert(1)>')).toContain('&lt;img');
});

test('only http(s) links become anchors', () => {
    expect(html('[ok](https://a.com/x)')).toContain('<a href="https://a.com/x"');
    expect(html('[bad](javascript:alert(1))')).not.toContain('<a');
    expect(html('[bad](data:text/html,x)')).not.toContain('<a');
    expect(html('[bad](/relative)')).not.toContain('<a');
});

test('bold, italic and bullets render; the PNG text drops the markers', () => {
    const md = '**Up** and *away*\n- one\n- [two](https://t.co)';
    expect(html(md)).toBe('<div class="pl-md"><p><strong>Up</strong> and <em>away</em></p><ul><li>one</li><li><a href="https://t.co" target="_blank" rel="noopener noreferrer nofollow">two</a></li></ul></div>');
    expect(plainMarkdown(md)).toBe('Up and away\n• one\n• two');
});
