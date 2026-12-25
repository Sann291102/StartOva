import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  BreadthBar, Button, Card, Change, ConfirmAction, DataList, DataTable, DayPicker, Dialog, EvidenceChip, Field, FilterBar, FreshnessStamp, KeyValue, LimitNote, LinkProvider,
  Locked, mapStep, PageHeader, RankedBars, Section, SectorMap, SectorMapKey, SegmentedControl, SidePanel, StripItem, InfoStrip, SymbolPeek, Tabs, Tag, TextInput, TileMap, Toast, Toggle, Unavailable,
  type DataColumn, type MapStock,
} from '..';
import { TaraStar } from '../brand';
import { expectAccessible } from '../test/setup';

const at = new Date('2026-12-23T09:02:00Z'); // 14:32 in India

describe('page and text', () => {
  it('a page has one h1, and sections are named by their heading', async () => {
    render(<main><PageHeader title="Markets" context="Prices as sent" actions={<Button>Add</Button>} /><Section title="News" meta="Today">x</Section></main>);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'News' })).toBeTruthy();
    await expectAccessible();
  });

  it('a move has arrow and sign, and a missing price is never a number', () => {
    const { container, rerender } = render(<Change value={0.985} />);
    expect(container.textContent).toBe('▲ +0.99%');
    rerender(<Change value={-1.39} />);
    expect(container.textContent).toBe('▼ −1.39%');
    rerender(<Change value={0} />);
    expect(container.textContent).toBe('0.00%');
    for (const none of [null, undefined, NaN]) {
      rerender(<Change value={none} />);
      expect(container.textContent).toBe('–');
    }
  });

  it('freshness is told in Indian time', () => {
    const { container, rerender } = render(<FreshnessStamp state="late" at={at} />);
    expect(container.textContent).toBe('14:32, not live');
    rerender(<FreshnessStamp state="closed" at={at} />);
    expect(container.textContent).toBe('14:32, closed');
    rerender(<FreshnessStamp state="delayed" delayMinutes={15} />);
    expect(container.textContent).toBe('Delayed by 15 min');
    rerender(<FreshnessStamp state="none" />);
    expect(container.textContent).toBe('No live price');
  });

  it('missing, locked, limit, labels', async () => {
    const again = vi.fn();
    render(
      <main>
        <Unavailable reason="Prices are not arriving." onRetry={again} />
        <Locked reason="Part of StartOva Intelligence." href="/intelligence/plans" />
        <LimitNote used={5} limit={5} plansHref="/plans" />
        <KeyValue items={[{ label: 'Lot size', value: 'Not reported' }]} />
        <EvidenceChip kind="calculated" /><Tag>You</Tag>
        <Card title="Saved">x</Card><Card look="alert">Careful</Card>
        <InfoStrip label="Indices"><StripItem onSelect={() => {}} selected>NIFTY 50</StripItem></InfoStrip>
      </main>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(again).toHaveBeenCalledOnce();
    expect(screen.getAllByRole('link', { name: 'See plans' }).map((a) => a.getAttribute('href'))).toEqual(['/intelligence/plans', '/plans']);
    expect(screen.getByRole('button', { name: 'NIFTY 50' }).getAttribute('aria-pressed')).toBe('true');
    await expectAccessible();
  });

  it('uses the link of the app', () => {
    render(<LinkProvider value={({ href, children }) => <a href={`/app${href}`}>{children}</a>}><Tabs label="Parts" current="/a" items={[{ href: '/a', label: 'A' }]} /></LinkProvider>);
    expect(screen.getByRole('link', { name: 'A' }).getAttribute('href')).toBe('/app/a');
  });
});

describe('choices', () => {
  it('tabs are links and the open one is marked', async () => {
    render(<Tabs label="Portfolio" current="/b" items={[{ href: '/a', label: 'Overview' }, { href: '/b', label: 'Orders' }]} />);
    expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Orders');
    await expectAccessible();
  });

  it('segments and days: click, arrows, Home and End', async () => {
    const pick = vi.fn();
    render(<><SegmentedControl label="Time" value="1D" onChange={pick} options={[{ value: '1D', label: '1D' }, { value: '1W', label: '1W' }, { value: '1M', label: '1M' }]} /><DayPicker label="Days" value="2026-12-23" onChange={pick} days={[{ date: '2026-12-23', count: 1 }, { date: '2026-12-25', closed: 'Christmas' }]} /></>);
    const user = userEvent.setup();
    await user.tab();
    await user.keyboard('{ArrowRight}{ArrowRight}{Enter}');
    expect(pick).toHaveBeenLastCalledWith('1M');
    await user.keyboard('{ArrowRight}{Enter}');
    expect(pick).toHaveBeenLastCalledWith('1D');
    await user.click(screen.getByRole('button', { name: /Friday/ }));
    expect(pick).toHaveBeenLastCalledWith('2026-12-25');
    expect(screen.getByRole('button', { name: /Wednesday/ }).textContent).toContain('1 entry');
    await expectAccessible();
  });
});

describe('DataTable', () => {
  type Row = { name: string; price: number | null };
  const columns: DataColumn<Row>[] = [
    { key: 'name', label: 'Stock', cell: (r) => r.name, sortBy: (r) => r.name, align: 'left' },
    { key: 'price', label: 'Price', cell: (r) => r.price ?? 'No price', sortBy: (r) => r.price },
  ];
  const names = () => screen.getAllByRole('rowheader').map((c) => c.textContent);

  it('sorts both ways and keeps a missing price last', async () => {
    render(<DataTable caption="Stocks" columns={columns} rowKey={(r) => r.name} rows={[{ name: 'A', price: 5 }, { name: 'B', price: null }, { name: 'C', price: -9 }]} />);
    const price = screen.getByRole('button', { name: 'Price' });
    await userEvent.click(price);
    expect(names()).toEqual(['A', 'C', 'B']);
    expect(screen.getByRole('columnheader', { name: /Price/ }).getAttribute('aria-sort')).toBe('descending');
    await userEvent.click(price);
    expect(names()).toEqual(['C', 'A', 'B']);
    await expectAccessible();
  });

  it('leaves the sort to the page when the page keeps it', async () => {
    const onSort = vi.fn();
    render(<DataTable caption="Stocks" columns={columns} rowKey={(r) => r.name} rows={[{ name: 'A', price: 1 }, { name: 'B', price: 2 }]} sort={null} onSort={onSort} />);
    await userEvent.click(screen.getByRole('button', { name: 'Price' }));
    expect(onSort).toHaveBeenCalledWith({ key: 'price', descending: true });
    expect(names()).toEqual(['A', 'B']);
  });

  it('draws 208 rows with less than 1,000 elements and still counts them all', () => {
    const rows = Array.from({ length: 208 }, (_, i) => ({ name: `S${i}`, price: i }));
    const { container } = render(<DataTable caption="Stocks" columns={columns} rowKey={(r) => r.name} rows={rows} maxHeight={600} />);
    expect(container.querySelectorAll('*').length).toBeLessThan(1000);
    expect(screen.getByRole('table').getAttribute('aria-rowcount')).toBe('209');
    const box = screen.getByRole('region', { name: 'Stocks' });
    box.scrollTop = 200 * 30;
    fireEvent.scroll(box);
    expect(names()).toContain('S207');
    expect(names()).not.toContain('S0');
  });

  it('a click on a row opens it, and leaves its buttons and marked text alone', async () => {
    const onRow = vi.fn();
    const own = vi.fn();
    const rows = [{ name: 'A', price: 1 }, { name: 'B', price: 2 }];
    const withButton: DataColumn<Row>[] = [{ key: 'name', label: 'Stock', cell: (r) => <button type="button" onClick={own}>{r.name}</button> }, columns[1]!];
    const { rerender } = render(<DataTable caption="Stocks" columns={withButton} rowKey={(r) => r.name} rows={rows} onRow={onRow} />);
    await userEvent.click(screen.getByRole('cell', { name: '2' }));
    expect(onRow.mock.calls).toEqual([[rows[1]]]);
    await userEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(own).toHaveBeenCalledTimes(1);
    expect(onRow).toHaveBeenCalledTimes(1);
    const marked = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => '2' } as Selection);
    fireEvent.click(screen.getByRole('cell', { name: '2' }));
    marked.mockRestore();
    expect(onRow).toHaveBeenCalledTimes(1);
    await expectAccessible();
    rerender(<DataTable caption="Stocks" columns={withButton} rowKey={(r) => r.name} rows={rows} />);
    expect(screen.getAllByRole('row')[1]!.className).not.toContain('cursor-pointer');
  });

  it('says why it is empty', () => {
    render(<DataTable caption="Orders" columns={columns} rowKey={(r) => r.name} rows={[]} empty="No orders yet today." />);
    expect(screen.getByText('No orders yet today.')).toBeTruthy();
  });
});

describe('market pictures', () => {
  const stocks: MapStock[] = [{ symbol: 'AAA', sector: 'Banks', changePct: 2.4, size: 5 }, { symbol: 'BBB', sector: 'Banks', changePct: null, size: 3 }, { symbol: 'CCC', sector: null, changePct: -1, size: 2 }];

  it('the map reads out moves, a missing price and a missing sector; arrows walk, Enter opens', async () => {
    const open = vi.fn();
    render(<><SectorMap stocks={stocks} height={400} label="F&O stocks" onOpen={open} /><SectorMapKey /></>);
    expect(screen.getByRole('button', { name: 'BBB no price' }).style.background).toBe('var(--map-none)');
    expect(within(screen.getByRole('group', { name: 'Not classified' })).getByRole('button', { name: 'CCC −1.00%' })).toBeTruthy();
    expect(screen.getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1);
    const user = userEvent.setup();
    await user.tab();
    const first = document.activeElement;
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).not.toBe(first);
    await user.keyboard('{Enter}');
    expect(open).toHaveBeenCalledOnce();
    await expectAccessible();
  });

  it('a stronger move has a stronger step, and only no move is neutral', () => {
    expect([-3, -1.2, -0.2, -0.04, 0, 0.04, 0.2, 1.2, 3].map(mapStep)).toEqual([0, 1, 2, 3, 3, 3, 4, 5, 6]);
  });

  it('the tile map writes a name and a change on every tile, however small, and has no grey', async () => {
    const open = vi.fn();
    const group = vi.fn();
    const many: MapStock[] = Array.from({ length: 300 }, (_, i) => ({ symbol: `STOCK${i}`, sector: 'Banks', changePct: (i % 9) - 4, size: i === 0 ? 1e6 : 1, detail: 'Test name' }));
    const groups = [{ name: 'Banks', text: '300 stocks, +1.00%', background: 'var(--map-5)', stocks: many }, { name: 'Other', stocks: [{ symbol: 'OLD', sector: null, changePct: -3, size: 1, old: true, detail: 'old price' }, { symbol: 'NONE', sector: null, changePct: null, size: 1 }] }];
    const { container } = render(<TileMap groups={groups} label="Map" onOpen={open} onGroup={group} />);
    const tiles = Array.from(container.querySelectorAll<HTMLElement>('[data-tile]'));
    expect(tiles).toHaveLength(302);
    for (const t of tiles) expect(t.textContent).toMatch(/^[A-Z0-9]+(?:[+−]?\d\.\d\d%|no price)$/);
    expect(container.innerHTML).not.toContain('--map-none');
    expect(screen.getByRole('button', { name: 'OLD −3.00%, old price' }).dataset.old).toBe('true');
    expect(tiles.filter((t) => t.tabIndex === 0)).toHaveLength(1);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Banks, 300 stocks, +1.00%. Show this one' }));
    expect(group).toHaveBeenCalledWith('Banks');
    tiles[0]!.focus();
    await user.keyboard('{ArrowRight}{Enter}');
    expect(open).toHaveBeenCalledWith('STOCK1');
    await expectAccessible();
  });

  it('the tile map shows the largest first and the rest on request, and a search result always', async () => {
    const stocks: MapStock[] = Array.from({ length: 30 }, (_, i) => ({ symbol: `S${i}`, sector: 'Banks', changePct: 1, size: 100 - i }));
    const { container } = render(<TileMap groups={[{ name: 'Banks', stocks }]} label="Map" onOpen={() => {}} most={10} marked={new Set(['S25'])} />);
    const shown = () => Array.from(container.querySelectorAll<HTMLElement>('[data-tile]')).map((t) => t.dataset.tile);
    expect(shown()).toEqual([...Array.from({ length: 10 }, (_, i) => `S${i}`), 'S25']);
    await userEvent.click(screen.getByRole('button', { name: 'Show 19 more of Banks' }));
    expect(shown()).toHaveLength(30);
  });

  it('208 tiles stay under 1,000 elements and fill the box', () => {
    const many = Array.from({ length: 208 }, (_, i) => ({ symbol: `S${i}`, sector: `Sector ${i % 12}`, changePct: i % 5, size: 1 + (i % 9) }));
    const { container } = render(<SectorMap stocks={many} height={600} label="Map" onOpen={() => {}} />);
    expect(screen.getAllByRole('button')).toHaveLength(208);
    expect(container.querySelectorAll('*').length).toBeLessThan(1000);
  });

  it('breadth and ranking are told in words too', async () => {
    const pick = vi.fn();
    render(<><BreadthBar up={120} unchanged={8} down={80} group="208 F&O stocks" /><RankedBars label="Sectors" onSelect={pick} rows={[{ key: 'm', label: 'Metals', value: 1.6 }, { key: 'x', label: 'Other', value: null }]} /><DataList label="News" items={[{ key: '1', time: '15:42', text: 'A headline', href: '/news/1' }]} /></>);
    expect(screen.getByRole('img', { name: '208 F&O stocks: 120 up, 8 unchanged, 80 down' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Metals/ }));
    expect(pick).toHaveBeenCalledWith('m');
    expect(screen.getByRole('button', { name: /Other/ }).textContent).toContain('–');
    await expectAccessible();
  });

  it('the preview waits 150 ms for the mouse, opens by keyboard, and Escape gives the focus back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const stock = { symbol: 'AAA', price: 2413.08, changePct: 0.99, freshness: 'closed' as const, at, closes: [1, 2, 3] };
    render(<main><SymbolPeek stock={stock} links={[{ href: '/research?symbol=AAA', label: 'Research' }]} /></main>);
    const name = screen.getByRole('button', { name: 'AAA' });
    fireEvent.mouseEnter(name);
    act(() => void vi.advanceTimersByTime(100));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => void vi.advanceTimersByTime(60));
    expect(screen.getByRole('dialog', { name: 'AAA, preview' }).textContent).toContain('2,413.08');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    vi.useRealTimers();
    const user = userEvent.setup();
    name.focus();
    await user.keyboard('{Enter}');
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('Research'));
    await expectAccessible();
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(name);
  });

  it('the preview says when there is no price', async () => {
    render(<SymbolPeek stock={{ symbol: 'BBB', price: null, changePct: null, freshness: 'none' }} links={[]} />);
    await userEvent.click(screen.getByRole('button', { name: 'BBB' }));
    expect(screen.getByRole('dialog').textContent).toContain('No live price');
  });
});

describe('windows and forms', () => {
  function Confirm({ onConfirm }: { onConfirm: (why: string) => void }) {
    const [open, setOpen] = useState(true);
    return <ConfirmAction open={open} title="Send to everyone?" effect="1,204 people get a message." action="Send 1,204 messages" stay="Go back" reason={{ label: 'Why?' }} typeToConfirm="SEND" onConfirm={onConfirm} onClose={() => setOpen(false)} />;
  }

  it('a dangerous action waits for the reason and the typed word', async () => {
    const send = vi.fn();
    render(<Confirm onConfirm={send} />);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Send 1,204 messages' });
    expect(button.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Why?'), '  Planned work ');
    expect(button.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText(/Type/), 'SEND');
    await expectAccessible();
    await userEvent.click(button);
    expect(send).toHaveBeenCalledWith('Planned work');
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a window opened again is empty from its first picture on, so nothing typed at once is lost', async () => {
    const first: Array<[string, boolean]> = [];
    const Seen = () => {
      useLayoutEffect(() => { first.push([screen.getByLabelText<HTMLInputElement>('Why?').value, screen.getByRole<HTMLButtonElement>('button', { name: 'Send', hidden: true }).disabled]); }, []);
      return null;
    };
    const at = (open: boolean) => <ConfirmAction open={open} title="Send?" effect={<Seen />} action="Send" stay="Go back" reason={{ label: 'Why?' }} onConfirm={() => {}} onClose={() => {}} />;
    const { rerender } = render(at(true));
    await userEvent.type(screen.getByLabelText('Why?'), 'The first reason');
    rerender(at(false));
    rerender(at(true));
    expect(first).toEqual([['', true], ['', true]]);
  });

  it('Escape closes a window, but not while something is being sent', () => {
    const close = vi.fn();
    const { rerender } = render(<Dialog open title="Edit" onClose={close} busy>x</Dialog>);
    const escape = () => screen.getByRole('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    act(() => void escape());
    expect(close).not.toHaveBeenCalled();
    rerender(<Dialog open title="Edit" onClose={close}>x</Dialog>);
    act(() => void escape());
    expect(close).toHaveBeenCalledOnce();
  });

  it('a panel has a name and a way out', async () => {
    const close = vi.fn();
    render(<SidePanel open title="Order 12" onClose={close}>Details</SidePanel>);
    expect(screen.getByRole('dialog', { name: 'Order 12' })).toBeTruthy();
    await expectAccessible();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('a wrong input is tied to its message; a switch and filters work', async () => {
    const flip = vi.fn();
    const reset = vi.fn();
    render(<main><Field label="Quantity" error="Whole numbers only">{(p) => <TextInput {...p} />}</Field><Toggle label="Sound" hint="On a new message" checked={false} onChange={flip} /><FilterBar label="Scan" active={2} results="14 stocks" onReset={reset}>x</FilterBar></main>);
    const input = screen.getByLabelText('Quantity');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('Whole numbers only');
    await userEvent.click(screen.getByRole('switch', { name: 'Sound' }));
    expect(flip).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole('button', { name: 'Reset 2 filters' }));
    expect(reset).toHaveBeenCalledOnce();
    await expectAccessible();
  });

  it('"Saved" leaves by itself, an error stays', () => {
    vi.useFakeTimers();
    const close = vi.fn();
    const { rerender } = render(<Toast message="Saved" onClose={close} />);
    act(() => void vi.advanceTimersByTime(6000));
    expect(close).toHaveBeenCalledOnce();
    rerender(<Toast message="Not saved" tone="error" onClose={close} />);
    act(() => void vi.advanceTimersByTime(60000));
    expect(close).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert')).toBeTruthy();
    vi.useRealTimers();
  });
});

describe('Tara', () => {
  it.each(['smile', 'no', 'listen', 'speak', 'off'] as const)('has the face %s', async (face) => {
    const { container } = render(<TaraStar size={78} face={face} title="Tara" />);
    expect(screen.getByRole('img', { name: 'Tara' }).dataset.face).toBe(face);
    expect(container.querySelectorAll('.tara-eyes')).toHaveLength(face === 'off' ? 0 : 1);
    await expectAccessible();
  });

  it('keeps only the star and the eyes below 24 px', () => {
    const { container } = render(<TaraStar size={16} />);
    expect(container.querySelectorAll('ellipse')).toHaveLength(2);
    expect(container.querySelectorAll('path')).toHaveLength(1);
  });
});
