import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import {
  computeMarkdownTableColumnLayout,
  estimateCellTextWidthPx,
  extractTableGridFromChildren,
  type TableGridData,
} from '../markdownTableLayout';

function pctSum(pcts: number[]): number {
  return pcts.reduce((acc, v) => acc + v, 0);
}

describe('markdownTableLayout', () => {
  it('keeps label column readable when right column has long Chinese prose (720px)', () => {
    const grid: TableGridData = {
      headers: [
        { text: '优点', chipCount: 0 },
        { text: '仓库里的具体表现', chipCount: 0 },
      ],
      rows: [
        {
          text: '企业集成的扩展边界清楚',
          chipCount: 0,
        },
        {
          text: '业务场景有具体的验收标准',
          chipCount: 0,
        },
        {
          text: '关键工程约束可以自动执行',
          chipCount: 0,
        },
      ].map((left) => [
        left,
        {
          text: '以飞书适配器为例，它对平台只声明了 provided 范围的连接器 SDK 依赖。开发新适配器时，可以围绕一套接口工作，较少牵动平台内部实现。',
          chipCount: 2,
        },
      ]),
    };

    const layout = computeMarkdownTableColumnLayout(grid, 720);
    expect(layout.columnCount).toBe(2);
    expect(layout.needsHorizontalScroll).toBe(false);
    expect(layout.widthsPx[0]).toBeGreaterThanOrEqual(175);
    expect(layout.widthsPx[1]).toBeGreaterThanOrEqual(480);
    expect(pctSum(layout.widthsPct)).toBeCloseTo(100, 2);
  });

  it('prevents label column from being crushed inside narrow 460px container', () => {
    const grid: TableGridData = {
      headers: [
        { text: '优点', chipCount: 0 },
        { text: '仓库里的具体表现', chipCount: 0 },
      ],
      rows: [
        [
          { text: '企业集成的扩展边界清楚', chipCount: 0 },
          {
            text: '合同审核、制度问答、问数等有独立场景包。问数尤其有代表性：验收会检查模型如何查看表结构、如何取数，以及工具调用参数是否符合预期。',
            chipCount: 2,
          },
        ],
      ],
    };

    const layout = computeMarkdownTableColumnLayout(grid, 460);
    expect(layout.columnCount).toBe(2);
    expect(layout.needsHorizontalScroll).toBe(false);
    expect(layout.widthsPx[0]).toBeGreaterThanOrEqual(145);
    expect(layout.widthsPx[1]).toBeGreaterThanOrEqual(220);
    expect(pctSum(layout.widthsPct)).toBeCloseTo(100, 2);
  });

  it('keeps short status column compact in 3-column table and gives space to prose', () => {
    const grid: TableGridData = {
      headers: [
        { text: '模块', chipCount: 0 },
        { text: '状态', chipCount: 0 },
        { text: '详细说明', chipCount: 0 },
      ],
      rows: [
        [
          { text: '连接器网关', chipCount: 0 },
          { text: '已完成', chipCount: 0 },
          {
            text: '支持多数据源自动识别、AST 只读安全审计以及 SSH 隧道转发，所有查询均记录审计日志并支持一键巡检。',
            chipCount: 1,
          },
        ],
      ],
    };

    const layout = computeMarkdownTableColumnLayout(grid, 720);
    expect(layout.columnCount).toBe(3);
    expect(layout.needsHorizontalScroll).toBe(false);
    expect(layout.widthsPx[1]).toBeLessThanOrEqual(110);
    expect(layout.widthsPx[0]).toBeGreaterThanOrEqual(100);
    expect(layout.widthsPx[2]).toBeGreaterThan(layout.widthsPx[0]);
    expect(layout.widthsPx[2]).toBeGreaterThan(layout.widthsPx[1]);
    expect(pctSum(layout.widthsPct)).toBeCloseTo(100, 2);
  });

  it('enables horizontal scroll for wide 6-column tables without collapsing columns', () => {
    const longCell = '这是一段较长的字段描述内容用于验证多列宽表横向滚动时的最小列宽保障机制';
    const grid: TableGridData = {
      headers: Array.from({ length: 6 }, (_, i) => ({ text: `列名${i + 1}`, chipCount: 0 })),
      rows: [Array.from({ length: 6 }, () => ({ text: longCell, chipCount: 0 }))],
    };

    const layout = computeMarkdownTableColumnLayout(grid, 720);
    expect(layout.columnCount).toBe(6);
    expect(layout.needsHorizontalScroll).toBe(true);
    expect(layout.minTableWidthPx).toBeGreaterThan(720);
    for (const w of layout.widthsPx) {
      expect(w).toBeGreaterThanOrEqual(160);
    }
    expect(pctSum(layout.widthsPct)).toBeCloseTo(100, 2);
  });

  it('handles short 2-column key-value table with balanced proportions', () => {
    const grid: TableGridData = {
      headers: [
        { text: '参数', chipCount: 0 },
        { text: '值', chipCount: 0 },
      ],
      rows: [
        [
          { text: 'timeout', chipCount: 0 },
          { text: '30s', chipCount: 0 },
        ],
        [
          { text: 'retries', chipCount: 0 },
          { text: '3', chipCount: 0 },
        ],
      ],
    };

    const layout = computeMarkdownTableColumnLayout(grid, 720);
    expect(layout.needsHorizontalScroll).toBe(false);
    expect(layout.widthsPx[0] + layout.widthsPx[1]).toBe(720);
    expect(Math.abs(layout.widthsPx[0] - layout.widthsPx[1])).toBeLessThan(200);
    expect(pctSum(layout.widthsPct)).toBeCloseTo(100, 2);
  });

  it('handles empty, 1-column, ragged rows, and chip width bonus in extractTableGridFromChildren', () => {
    expect(computeMarkdownTableColumnLayout({ headers: [], rows: [] }, 720)).toEqual({
      columnCount: 0,
      widthsPx: [],
      widthsPct: [],
      minTableWidthPx: 0,
      needsHorizontalScroll: false,
    });

    const single = computeMarkdownTableColumnLayout(
      { headers: [{ text: '标题', chipCount: 0 }], rows: [[{ text: '内容', chipCount: 0 }]] },
      640,
    );
    expect(single.columnCount).toBe(1);
    expect(single.widthsPct).toEqual([100]);
    expect(single.needsHorizontalScroll).toBe(false);

    const children = [
      createElement(
        'thead',
        { key: 'h' },
        createElement(
          'tr',
          null,
          createElement('th', null, '列A'),
          createElement('th', null, '列B'),
        ),
      ),
      createElement(
        'tbody',
        { key: 'b' },
        createElement(
          'tr',
          null,
          createElement('td', null, '文本', createElement('code', null, 'provided')),
          createElement('td', null, createElement('a', { href: '#x' }, '飞书适配器 POM')),
          createElement('td', null, '多出的一列'),
        ),
      ),
    ];

    const grid = extractTableGridFromChildren(children);
    expect(grid.headers.length).toBe(3);
    expect(grid.rows[0].length).toBe(3);
    expect(grid.rows[0][0].chipCount).toBe(1);
    expect(grid.rows[0][1].chipCount).toBe(1);
    expect(grid.rows[0][2].text).toBe('多出的一列');

    expect(estimateCellTextWidthPx('abc', 2)).toBeGreaterThan(estimateCellTextWidthPx('abc', 0));
    expect(estimateCellTextWidthPx('中文测试', 0)).toBeGreaterThan(
      estimateCellTextWidthPx('abcd', 0),
    );
  });
});
