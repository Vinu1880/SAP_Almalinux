'use client';

import React from 'react';
import { ChevronRight, Send, Trash2, XCircle, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { LIVE_STATUSES, dayOf, daysFrom, splitByDay, virtualPikettRow } from '@/lib/pikettWeek';

export interface PikettWeekGroup {
  key: string;
  monday: string;
  pikett: any;
  rows: any[];
}

interface PikettWeekTableProps {
  groups: PikettWeekGroup[];
  selected: Set<string>;
  expanded: Set<string>;
  onToggleRow: (id: string) => void;
  onToggleRows: (ids: string[], select: boolean) => void;
  onToggleExpanded: (key: string) => void;
  onReassign: (row: any, scope: 'day' | 'week') => void;
  onCancelRows: (rows: any[]) => void;
  onDeleteRows: (rows: any[]) => void;
  onDeleteRow: (row: any) => void;
  renderStatus: (status: string) => React.ReactNode;
  ccLabel: (row: any) => string | null;
  locale: string;
  onSort: (field: 'date' | 'sent') => void;
  sortIcon: (field: 'date' | 'sent') => React.ReactNode;
  labels: {
    pikett: string; holders: string; date: string; actions: string; sentBy: string;
    reassign: string; cancelWeek: string; deleteWeek: string; deleteDay: string;
    days: (count: number) => string; expand: string; collapse: string; selectAll: string;
    noHolder: string; replaces: (name: string) => string;
  };
}

const name = (u: any) => (u ? `${u.firstName} ${u.lastName}` : '');

/**
 * Sent piketts, one line per pikett and week.
 *
 * A pikett is planned and changed by the week, and what matters is who holds
 * each day now. The week line says that at a glance — one holder, or each
 * person with their days when the week is shared. Folding it out lists the
 * days, each with its current holder; replaced rows stay underneath as a grey
 * trace instead of lines of their own.
 */
export function PikettWeekTable({
  groups, selected, expanded, onToggleRow, onToggleRows, onToggleExpanded,
  onReassign, onCancelRows, onDeleteRows, onDeleteRow, renderStatus, ccLabel, locale, onSort, sortIcon, labels,
}: PikettWeekTableProps) {
  const fmt = (d: string, withWeekday = false) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, {
      ...(withWeekday ? { weekday: 'short' as const } : {}),
      day: '2-digit', month: '2-digit',
    });

  const sortable = (field: 'date' | 'sent', label: string) => (
    <th
      className="text-left text-slate-600 font-medium py-3 px-2 cursor-pointer select-none group"
      onClick={() => onSort(field)}
    >
      <span className="inline-flex items-center gap-1.5 px-2 py-1 -mx-2 -my-1 rounded-md hover:bg-slate-100 transition-colors">
        {label}
        {sortIcon(field)}
      </span>
    </th>
  );

  // Per week: the days from the first to the last planned one, each with its
  // holder, and the holders summed up.
  const weeks = groups.map(g => {
    const byDay = splitByDay(g.rows);
    const planned = Array.from(byDay.keys()).sort();
    const days = daysFrom(planned[0], planned[planned.length - 1]).map(d => ({
      day: d,
      current: byDay.get(d)?.current || null,
      history: byDay.get(d)?.history || [],
    }));
    const current = days.map(x => x.current).filter(Boolean) as any[];
    const holders = new Map<string, { user: any; days: string[]; statuses: Map<string, number> }>();
    for (const r of current) {
      if (!holders.has(r.userId)) holders.set(r.userId, { user: r.user, days: [], statuses: new Map() });
      const h = holders.get(r.userId)!;
      h.days.push(dayOf(r.date));
      h.statuses.set(r.status, (h.statuses.get(r.status) || 0) + 1);
    }
    const holderList = Array.from(holders.values()).sort((a, b) => b.days.length - a.days.length);
    return { g, days, current, holderList };
  });

  const pageIds = weeks.flatMap(w => w.current.map(r => r.id));
  const allOnPage = pageIds.length > 0 && pageIds.every(id => selected.has(id));

  const statusLine = (statuses: Map<string, number>) => (
    <span className="inline-flex flex-wrap items-center gap-1">
      {Array.from(statuses.entries()).map(([status, n]) => (
        <span key={status} className="inline-flex items-center gap-1">
          {renderStatus(status)}
          {n > 1 && <span className="text-xs text-slate-500 tabular-nums">×{n}</span>}
        </span>
      ))}
    </span>
  );

  return (
    <table className="w-full">
      <thead>
        <tr className="border-b border-slate-200">
          <th className="w-8 py-3 px-2">
            <input
              type="checkbox"
              aria-label={labels.selectAll}
              checked={allOnPage}
              onChange={() => onToggleRows(pageIds, !allOnPage)}
              className="h-4 w-4 accent-blue-600 cursor-pointer"
            />
          </th>
          <th className="text-left text-slate-600 font-medium py-3 px-2">{labels.pikett}</th>
          {sortable('date', labels.date)}
          <th className="text-left text-slate-600 font-medium py-3 px-2">{labels.holders}</th>
          <th className="text-left text-slate-600 font-medium py-3 px-2">{labels.actions}</th>
          {sortable('sent', labels.sentBy)}
        </tr>
      </thead>
      <tbody>
        {weeks.map(({ g, days, current, holderList }) => {
          const ids = current.map(r => r.id);
          const picked = ids.filter(id => selected.has(id)).length;
          const isOpen = expanded.has(g.key);
          const live = current.filter(r => LIVE_STATUSES.has(r.status));
          const first = days[0].day;
          const last = days[days.length - 1].day;
          const anchor = current[0] || virtualPikettRow(g.pikett, first);
          const sender = [...g.rows]
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
            .find(r => r.sentBy)?.sentBy;
          const single = holderList.length === 1 && days.every(x => !!x.current);
          const empty = days.filter(x => !x.current);

          return (
            <React.Fragment key={g.key}>
              <tr className={`border-b border-slate-100 transition-colors ${picked > 0 ? 'bg-blue-50/40' : 'hover:bg-slate-50'}`}>
                <td className="py-4 px-2 align-top">
                  <input
                    type="checkbox"
                    aria-label={`${g.pikett?.name} ${fmt(first)}`}
                    checked={ids.length > 0 && picked === ids.length}
                    ref={el => { if (el) el.indeterminate = picked > 0 && picked < ids.length; }}
                    onChange={() => onToggleRows(ids, picked !== ids.length)}
                    className="h-4 w-4 mt-1 accent-blue-600 cursor-pointer"
                  />
                </td>
                <td className="py-4 px-2 align-top">
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleExpanded(g.key)}
                      aria-label={isOpen ? labels.collapse : labels.expand}
                      aria-expanded={isOpen}
                      className="rounded p-1 -mt-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
                    >
                      <ChevronRight className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                    </button>
                    <div>
                      <p className="font-medium text-slate-800">{g.pikett?.name}</p>
                      <p className="text-xs text-slate-500">24/7</p>
                    </div>
                  </div>
                </td>
                <td className="py-4 px-2 align-top text-slate-600 tabular-nums whitespace-nowrap">
                  {fmt(first)} → {fmt(last)}
                  <span className="ml-1.5 text-xs text-slate-400">({labels.days(days.length)})</span>
                </td>
                <td className="py-4 px-2 align-top">
                  <div className="space-y-1.5">
                    {holderList.map(h => (
                      <div key={h.user?.id || 'unknown'} className="flex flex-wrap items-center gap-2">
                        <span className="w-7 h-7 bg-gradient-to-br from-slate-600 to-slate-700 rounded-full flex items-center justify-center flex-shrink-0">
                          <span className="text-white text-[10px] font-medium">
                            {h.user?.firstName?.[0]}{h.user?.lastName?.[0]}
                          </span>
                        </span>
                        <span className="font-medium text-slate-800 text-sm">{name(h.user)}</span>
                        {!single && (
                          <span className="text-xs text-slate-500 capitalize">
                            {h.days.map(d => fmt(d, true)).join(', ')}
                          </span>
                        )}
                        {statusLine(h.statuses)}
                      </div>
                    ))}
                    {empty.length > 0 && (
                      <p className="text-xs text-amber-700 capitalize">
                        {labels.noHolder} : {empty.map(x => fmt(x.day, true)).join(', ')}
                      </p>
                    )}
                  </div>
                </td>
                <td className="py-4 px-2 align-top">
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onReassign(anchor, 'week')}
                      className="hover:bg-blue-50 hover:text-blue-600 hover:border-blue-300"
                    >
                      <Send className="w-4 h-4 mr-2" />
                      {labels.reassign}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={live.length === 0}
                      onClick={() => onCancelRows(live)}
                      title={labels.cancelWeek}
                      aria-label={labels.cancelWeek}
                      className="hover:bg-amber-50 hover:text-amber-700 hover:border-amber-300"
                    >
                      <XCircle className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onDeleteRows(g.rows)}
                      title={labels.deleteWeek}
                      aria-label={labels.deleteWeek}
                      className="hover:bg-red-100 hover:text-red-600 hover:border-red-300"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </td>
                <td className="py-4 px-2 align-top text-xs">
                  {sender
                    ? <p className="font-medium text-slate-700">{name(sender)}</p>
                    : <span className="text-slate-400">—</span>}
                </td>
              </tr>

              {isOpen && days.map(({ day, current: r, history }) => {
                const target = r || virtualPikettRow(g.pikett, day);
                const cc = r ? ccLabel(r) : null;
                return (
                  <tr key={`${g.key}|${day}`} className={`border-b border-slate-100 text-sm ${r && selected.has(r.id) ? 'bg-blue-50/40' : 'bg-slate-50/50'}`}>
                    <td className="py-2 px-2 align-top">
                      {r && (
                        <input
                          type="checkbox"
                          aria-label={fmt(day, true)}
                          checked={selected.has(r.id)}
                          onChange={() => onToggleRow(r.id)}
                          className="h-4 w-4 ml-0.5 accent-blue-600 cursor-pointer"
                        />
                      )}
                    </td>
                    <td className="py-2 px-2" />
                    <td className="py-2 px-2 align-top text-slate-600 tabular-nums capitalize">{fmt(day, true)}</td>
                    <td className="py-2 px-2 align-top">
                      {r ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-800">{name(r.user)}</span>
                          {renderStatus(r.status)}
                          {cc && (
                            <Badge variant="outline" className="text-[10px] bg-sky-50 border-sky-200 text-sky-700 px-1 py-0 gap-1">
                              <Users className="w-3 h-3" />{cc}
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-amber-700">{labels.noHolder}</span>
                      )}
                      {history.length > 0 && (
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {history.map(h => labels.replaces(name(h.user))).join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="py-2 px-2 align-top">
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onReassign(target, 'day')}
                          className="h-7 text-xs hover:bg-blue-50 hover:text-blue-600 hover:border-blue-300"
                        >
                          <Send className="w-3.5 h-3.5 mr-1.5" />
                          {labels.reassign}
                        </Button>
                        {r && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onDeleteRow(r)}
                            title={labels.deleteDay}
                            aria-label={labels.deleteDay}
                            className="h-7 px-2 hover:bg-red-100 hover:text-red-600 hover:border-red-300"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-2" />
                  </tr>
                );
              })}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
