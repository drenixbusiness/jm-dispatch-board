// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroupHeader, TruckRow } from '@jm/shared';
import { BoardGrid } from './BoardGrid';
import { LIST_CAP, Select } from './Select';
import { StatusMenu } from './StatusMenu';
import { StatusPill } from './StatusPill';

const row = (id: string, d: string | null, status = 'READY'): TruckRow => ({
  truck_id: id,
  driver: `Driver ${id}`,
  unit: '01',
  eq: 'V',
  phone: '6302706419',
  status,
  load: '',
  eta_raw: '',
  eta_utc: null,
  eta_stop: null,
  origin: '',
  destination: '',
  total: 9100,
  notes: '<b>not html</b>',
  dispatcher_id: d,
  sort_order: 1,
  version: 0,
  updated_by: 'x',
  updated_at_utc: '2026-11-06T15:00:00Z',
});

const groups: GroupHeader[] = [
  {
    dispatcher_id: 'D1',
    name: 'MAGNUS',
    label: 'MAGNUS',
    sort_order: 1,
    main_disp: 'MAGNUS',
    main_upd: 'DAVE',
    afterhours: 'Avazbek',
  },
  {
    dispatcher_id: 'D2',
    name: 'FRANK',
    label: 'FRANK',
    sort_order: 2,
    main_disp: 'FRANK',
    main_upd: 'DAVE',
    afterhours: 'Avazbek',
  },
];

afterEach(cleanup);

describe('StatusPill', () => {
  it('prints the code, a triangle for warning statuses, dashed for UPCOMING', () => {
    const { container, rerender } = render(<StatusPill code="NO ANSWER" />);
    expect(screen.getByText('NO ANSWER')).toBeTruthy();
    expect(container.querySelector('[aria-label="warning"]')).toBeTruthy();
    rerender(<StatusPill code="UPCOMING" />);
    expect((container.firstChild as HTMLElement).style.border).toContain('dashed');
  });
});

describe('StatusMenu', () => {
  it('lists all 17 statuses and picks one by hotkey', () => {
    const onPick = vi.fn();
    render(<StatusMenu current="READY" allowUpcoming onPick={onPick} onClose={() => undefined} />);
    expect(screen.getAllByRole('option')).toHaveLength(17);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'q' });
    expect(onPick).toHaveBeenCalledWith('HOME');
  });
  it('hides UPCOMING for dispatch users', () => {
    render(
      <StatusMenu
        current="READY"
        allowUpcoming={false}
        onPick={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(screen.getAllByRole('option')).toHaveLength(16);
  });
});

describe('BoardGrid', () => {
  it('renders groups, UPCOMING, read-only tag; text is plain (no HTML)', () => {
    const { container } = render(
      <BoardGrid
        rows={[row('T001', 'D1'), row('T002', 'D2'), row('T003', null, 'UPCOMING')]}
        groups={groups}
        planReachValue={8000}
        canEditRow={(r) => r.dispatcher_id === 'D1'}
        allowUpcoming
        onEdit={() => undefined}
      />,
    );
    expect(screen.getAllByText('UPCOMING').length).toBe(2); // section header + pill
    // Titles as the sheet writes them; the group the user cannot edit carries a lock.
    expect(screen.getByText('MAGNUS')).toBeTruthy();
    expect(screen.getAllByText('Main Upd:').length).toBe(groups.length);
    expect(
      container.querySelectorAll('.group-row [aria-label="read-only"]').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('<b>not html</b>').length).toBe(3);
    expect(container.querySelector('b')).toBeNull(); // notes are text, never markup
    expect(screen.getAllByText('$1,100.00').length).toBe(3); // plan reach 9100 - 8000
    expect(screen.getAllByText('(630) 270-6419').length).toBe(3);
  });

  it('keyboard: Enter edits, typing + Enter commits, Esc cancels', () => {
    vi.useFakeTimers();
    const onEdit = vi.fn();
    const onEditLoad = vi.fn();
    render(
      <BoardGrid
        rows={[row('T001', 'D1')]}
        groups={groups}
        planReachValue={8000}
        canEditRow={() => true}
        allowUpcoming
        onEdit={onEdit}
        onEditLoad={onEditLoad}
      />,
    );
    const load = document.querySelector('[data-col="load"]') as HTMLElement;
    act(() => load.focus());
    fireEvent.keyDown(load, { key: 'Enter' });
    expect(onEditLoad).toHaveBeenCalledWith(expect.objectContaining({ truck_id: 'T001' }));
    const eta = document.querySelector('[data-col="eta_raw"]') as HTMLElement;
    act(() => eta.focus());
    fireEvent.keyDown(eta, { key: 'Enter' });
    const input = screen.getByLabelText('ETA') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '06 5 PM' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onEdit).toHaveBeenCalledWith('T001', 'eta_raw', '06 5 PM');
    expect(onEdit).toHaveBeenCalledTimes(1);
    const notes = document.querySelector('[data-col="notes"]') as HTMLElement;
    act(() => notes.focus());
    fireEvent.keyDown(notes, { key: 'x' });
    fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'Escape' });
    expect(onEdit).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('read-only cells do not open an editor', () => {
    const onEdit = vi.fn();
    render(
      <BoardGrid
        rows={[row('T002', 'D2')]}
        groups={groups}
        planReachValue={8000}
        canEditRow={() => false}
        allowUpcoming
        onEdit={onEdit}
      />,
    );
    const load = document.querySelector('[data-col="load"]') as HTMLElement;
    fireEvent.keyDown(load, { key: 'Enter' });
    expect(screen.queryByLabelText('Load')).toBeNull();
  });
});

describe('Select with a search box', () => {
  // jsdom has no scrolling.
  Element.prototype.scrollIntoView = () => {};
  const names = Array.from({ length: 400 }, (_, i) => `DRIVER ${String(i).padStart(3, '0')}`);
  const options = [
    { value: '', label: 'All drivers' },
    ...names.map((n) => ({ value: n, label: n })),
  ];

  it('draws at most LIST_CAP rows, filters as you type and picks with Enter', () => {
    const onChange = vi.fn();
    render(
      <Select label="Driver name" searchable value="" onChange={onChange} options={options} />,
    );
    fireEvent.click(screen.getByRole('combobox', { name: 'Driver name' }));
    expect(screen.getAllByRole('option')).toHaveLength(LIST_CAP);
    expect(screen.getByText(`${options.length - LIST_CAP} more: type to narrow down`)).toBeTruthy();
    const box = screen.getByLabelText('Search Driver name');
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: '39' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'DRIVER 039',
      'DRIVER 139',
      'DRIVER 239',
      'DRIVER 339',
      'DRIVER 390',
      'DRIVER 391',
      'DRIVER 392',
      'DRIVER 393',
      'DRIVER 394',
      'DRIVER 395',
      'DRIVER 396',
      'DRIVER 397',
      'DRIVER 398',
      'DRIVER 399',
    ]);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('DRIVER 139');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('typing on the closed button opens the list with those letters', () => {
    render(
      <Select label="Driver name" searchable value="" onChange={() => {}} options={options} />,
    );
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Driver name' }), { key: '7' });
    expect((screen.getByLabelText('Search Driver name') as HTMLInputElement).value).toBe('7');
    expect(screen.getAllByRole('option')[0]?.textContent).toBe('DRIVER 007');
    fireEvent.keyDown(screen.getByLabelText('Search Driver name'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
