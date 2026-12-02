'use client';
export const dynamic = 'force-dynamic';

import React, { useState, useMemo } from 'react';
import ProtectedRoute from '@/components/ProtectedRoute';
import Navigation from '@/components/Navigation';
import { useTranslations, useLocale } from 'next-intl';
import { CcSelector } from '@/components/CcSelector';
import { DateField } from '@/components/DateField';
import { PikettWeekTable, PikettWeekGroup } from '@/components/PikettWeekTable';
import { LIVE_STATUSES, addDays, dayOf, mondayOf, splitByDay, virtualPikettRow } from '@/lib/pikettWeek';
import { subjectWithCc, ccAttendees, resolveCc, joinNames } from '@/lib/ccInvite';
import {
  CheckCircle, XCircle, Clock3, TrendingUp, Users, Calendar, Filter,
  Download, RefreshCw, Loader2, Send, AlertCircle, X, Network,
  FilterX, ArrowUpDown, ArrowUp, ArrowDown, Trash2, AlertTriangle,
  ChevronLeft, ChevronRight, Scissors, Search, Undo2
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { useShiftAssignments } from '@/lib/hooks/useShiftAssignments';
import { usePikettAssignments } from '@/lib/hooks/usePikettAssignments';
import { useUsers } from '@/lib/hooks/useUsers';
import { useTeams } from '@/lib/hooks/useTeams';
import { useHolidays } from '@/lib/hooks/useHolidays';
import { useShifts } from '@/lib/hooks/useShifts';
import { usePiketts } from '@/lib/hooks/usePiketts';
import { useAuthFetch, useAuthReady } from '@/lib/hooks/useAuthFetch';
import { useAuth } from '@/contexts/AuthContext';
import { useAutoSync } from '@/contexts/AutoSyncContext';

// An absence only blocks a shift when it covers a real part of the day. Below
// this, an "out of office" is an errand, not a day off.
const MIN_OOF_HOURS = 4;

const DashboardPage = () => {
  const t = useTranslations('dashboard');
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const authFetch = useAuthFetch();
  const isReady = useAuthReady();
  const { getAccessToken } = useAuth();
  const [dateFilter, setDateFilter] = useState<'7d' | '30d' | '90d' | '180d' | 'all'>('all');
  // Year of the shift date. "all" spans every year, which stops being readable
  // once two of them overlap: the stats above the table would mix them.
  const [yearFilter, setYearFilter] = useState<number | 'all'>(new Date().getFullYear());
  const [selectedTeam, setSelectedTeam] = useState<string>('all');
  const [selectedView, setSelectedView] = useState<'shifts' | 'users' | 'calendar'>('shifts');
  const [mode, setMode] = useState<'shifts' | 'pikett'>('shifts');
  const { nextSyncIn, syncing, syncMessage, triggerSync } = useAutoSync();
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const [resendingAssignment, setResendingAssignment] = useState<any | null>(null);
  const [selectedNewUser, setSelectedNewUser] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [deletingAssignment, setDeletingAssignment] = useState<any | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [splittingAssignment, setSplittingAssignment] = useState<any | null>(null);
  const [splitSegments, setSplitSegments] = useState<Array<{ start: string; end: string; userId: string; ccUserIds?: string[] }>>([]);
  // Copied people for the resend dialog, reset each time it opens.
  const [resendCc, setResendCc] = useState<string[]>([]);
  // "Other users" group in the resend dialog: closed until asked for, since
  // handing a shift outside the roster is a one-off.
  const [resendOutsidersOpen, setResendOutsidersOpen] = useState(false);
  const [resendOutsiderSearch, setResendOutsiderSearch] = useState('');
  const [splitting, setSplitting] = useState(false);

  // Pikett reassign: how far the change reaches, and the holder's days of that
  // week it can reach (read fresh when the dialog opens).
  const [resendScope, setResendScope] = useState<'day' | 'rest' | 'week'>('day');
  const [pikettWeekRows, setPikettWeekRows] = useState<any[]>([]);
  // The dialog the loaded week rows belong to: until they arrive, nothing
  // week-wide is computed — a half-known week offered the wrong people.
  const [pikettWeekFor, setPikettWeekFor] = useState<string | null>(null);
  // Also take the days someone else holds, when the admin ticks it.
  const [includeHeldDays, setIncludeHeldDays] = useState(false);
  // Pikett list: ticked days, unfolded weeks, and a pending bulk action.
  const [selectedPikettRows, setSelectedPikettRows] = useState<Set<string>>(new Set());
  const [expandedPikettWeeks, setExpandedPikettWeeks] = useState<Set<string>>(new Set());
  const [pikettBulk, setPikettBulk] = useState<{ kind: 'cancel' | 'delete'; rows: any[] } | null>(null);
  const [pikettBulkBusy, setPikettBulkBusy] = useState(false);

  const [selectedUser, setSelectedUser] = useState<string>('all');
  const [selectedShift, setSelectedShift] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [sortByDate, setSortByDate] = useState<'asc' | 'desc' | null>('asc');
  // Which date the list is sorted on: the shift's own date, or when it was sent.
  const [sortField, setSortField] = useState<'date' | 'sent'>('date');
  const [selectedSender, setSelectedSender] = useState<string>('all');

  // Clicking the active column cycles asc → desc → off; another column starts at asc.
  const toggleSort = (field: 'date' | 'sent') => {
    if (sortField !== field) {
      setSortField(field);
      setSortByDate('asc');
      return;
    }
    setSortByDate(prev => prev === 'asc' ? 'desc' : prev === 'desc' ? null : 'asc');
  };
  const sortIcon = (field: 'date' | 'sent') => {
    if (sortField !== field || !sortByDate) {
      return <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500" />;
    }
    return sortByDate === 'asc'
      ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
      : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />;
  };

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const now = new Date();
  const [calendarMonth, setCalendarMonth] = useState(now.getMonth());
  const [calendarYear, setCalendarYear] = useState(now.getFullYear());
  const [calendarAssignments, setCalendarAssignments] = useState<any[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [selectedCalendarDay, setSelectedCalendarDay] = useState<string | null>(null);

  const resetFilters = () => {
    setSelectedUser('all');
    setSelectedShift('all');
    setSelectedStatus('all');
    setSelectedDate('');
    setSelectedSender('all');
    setSortField('date');
    setSortByDate('asc');
    setCurrentPage(1);
  };

  React.useEffect(() => {
    setCurrentPage(1);
  }, [selectedUser, selectedShift, selectedStatus, selectedDate, selectedSender, dateFilter, yearFilter, selectedTeam]);

  React.useEffect(() => {
    resetFilters();
    setSelectedCalendarDay(null);
  }, [mode]);

  const shiftData = useShiftAssignments({
    dateFilter: dateFilter === 'all' ? undefined : dateFilter,
    year: yearFilter === 'all' ? undefined : yearFilter,
    teamId: selectedTeam === 'all' ? undefined : selectedTeam
  });

  const pikettData = usePikettAssignments({
    dateFilter: dateFilter === 'all' ? undefined : dateFilter,
    year: yearFilter === 'all' ? undefined : yearFilter,
    teamId: selectedTeam === 'all' ? undefined : selectedTeam
  });

  const { assignments, stats, userStats, loading, error, refresh } =
    mode === 'shifts' ? shiftData : pikettData;

  const { users, loading: usersLoading } = useUsers();
  const { teams } = useTeams();

  const generateCalendarDays = (): (Date | null)[] => {
    const firstDay = new Date(calendarYear, calendarMonth, 1);
    const lastDay = new Date(calendarYear, calendarMonth + 1, 0);
    const startPadding = (firstDay.getDay() + 6) % 7; // Monday = 0
    const days: (Date | null)[] = Array(startPadding).fill(null);
    for (let d = 1; d <= lastDay.getDate(); d++) {
      days.push(new Date(calendarYear, calendarMonth, d));
    }
    while (days.length % 7 !== 0) days.push(null);
    return days;
  };

  const calendarByDate = useMemo(() => {
    const map: Record<string, any[]> = {};
    calendarAssignments.forEach(a => {
      const key = new Date(a.date).toISOString().split('T')[0];
      (map[key] ||= []).push(a);
    });
    return map;
  }, [calendarAssignments]);

  // Wall-clock stamp with no zone marker. Paired with timeZone, Graph applies
  // CET or CEST itself, so a shift stays at its configured hour year-round.
  // toISOString() would send an instant built in the server's zone (UTC in the
  // container) while labelling it Zurich, shifting events by one to two hours.
  const localDateTime = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` +
    `T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;

  // Consecutive days grouped into runs: one pikett invitation per run.
  const contiguousRanges = (days: string[]): string[][] => {
    const ranges: string[][] = [];
    for (const d of Array.from(new Set(days)).sort()) {
      const last = ranges[ranges.length - 1];
      if (last && addDays(last[last.length - 1], 1) === d) last.push(d);
      else ranges.push([d]);
    }
    return ranges;
  };

  // A pikett run goes from its handover hour on the first day to the same
  // hour the day after the last one.
  const pikettWindow = (pikett: any, range: string[]) => {
    const hour = (pikett?.startHour || '08:00').slice(0, 5);
    return {
      start: { dateTime: `${range[0]}T${hour}:00`, timeZone: 'Europe/Zurich' },
      end: { dateTime: `${addDays(range[range.length - 1], 1)}T${hour}:00`, timeZone: 'Europe/Zurich' },
    };
  };

  const buildPikettEvent = (pikett: any, holder: any, cc: any[], range: string[]) => {
    const name = pikett?.name || '';
    const hour = (pikett?.startHour || '08:00').slice(0, 5);
    return {
      subject: subjectWithCc(`${name} - ${holder.firstName} ${holder.lastName}`, cc),
      body: { contentType: 'HTML', content: `<h2>${name}</h2><p>${hour} → ${hour}</p>` },
      ...pikettWindow(pikett, range),
      attendees: [
        { emailAddress: { address: holder.email, name: `${holder.firstName} ${holder.lastName}` }, type: 'required' },
        ...ccAttendees(cc),
      ],
      location: { displayName: 'Office' },
      isReminderOn: true,
      reminderMinutesBeforeStart: 1440,
      responseRequested: true,
      allowNewTimeProposals: false,
      showAs: 'busy',
      categories: ['Pikett', name],
    };
  };

  // One pikett invitation covers a holder's contiguous days (Mon 08:00 → next
  // Mon 08:00). Taking days out must leave the others alone: each invitation is
  // cut back to what remains, a second one goes out for the days after a gap,
  // and only an invitation with nothing left is cancelled. The rows may come
  // from several invitations — a week already split by an earlier change.
  // Returns false when Outlook could not be brought in line.
  const detachPikettDays = async (rows: any[], graphToken: string): Promise<boolean> => {
    const withEvent = rows.filter(r => r.outlookEventId);
    if (withEvent.length === 0) return true;
    const removedIds = new Set(rows.map(r => r.id));
    const headers = { 'Content-Type': 'application/json', 'X-Graph-Token': graphToken };
    const days = withEvent.map(r => dayOf(r.date)).sort();

    let around: any[] = [];
    try {
      const res = await authFetch(`/api/pikett-assignments?startDate=${addDays(days[0], -14)}&endDate=${addDays(days[days.length - 1], 14)}`);
      if (!res.ok) return false;
      const data = await res.json();
      around = Array.isArray(data) ? data : [];
    } catch {
      return false;
    }

    let ok = true;
    for (const eventId of Array.from(new Set(withEvent.map(r => r.outlookEventId as string)))) {
      const sample = withEvent.find(r => r.outlookEventId === eventId);
      const pikett = sample.pikett;
      const mailbox = pikett?.senderMailbox || 'me';
      const siblings = around.filter((a: any) =>
        !removedIds.has(a.id) && a.outlookEventId === eventId && a.status !== 'CANCELLED'
      );

      if (siblings.length === 0) {
        const r = await authFetch('/api/outlook/send-event', {
          method: 'DELETE', headers, body: JSON.stringify({ mailbox, eventId }),
        }).catch(() => null);
        if (!r?.ok) ok = false;
        continue;
      }

      const ranges = contiguousRanges(siblings.map((a: any) => dayOf(a.date)));
      const patched = await authFetch('/api/outlook/send-event', {
        method: 'PATCH', headers,
        body: JSON.stringify({ mailbox, eventId, changes: pikettWindow(pikett, ranges[0]) }),
      }).catch(() => null);
      if (!patched?.ok) ok = false;

      for (const r of ranges.slice(1)) {
        const keeper = siblings.find((a: any) => dayOf(a.date) === r[0]);
        const holder = keeper?.user || sample.user;
        const cc = resolveCc(keeper?.ccUserIds || [], users || []);
        const sent = await authFetch('/api/outlook/send-event', {
          method: 'POST', headers,
          body: JSON.stringify({ mailbox, event: buildPikettEvent(pikett, holder, cc, r) }),
        }).catch(() => null);
        if (!sent?.ok) { ok = false; continue; }
        const { eventId: newId } = await sent.json();
        for (const a of siblings.filter((x: any) => r.includes(dayOf(x.date)))) {
          await authFetch(`/api/pikett-assignments/${a.id}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ outlookEventId: newId }),
          }).catch(() => null);
        }
      }
    }
    return ok;
  };

  const detachPikettDay = (row: any, eventId: string, graphToken: string) =>
    detachPikettDays([{ ...row, outlookEventId: eventId }], graphToken);

  const statusDotColor = (status: string) => {
    switch (status) {
      case 'ACCEPTED': return 'bg-green-500';
      case 'REFUSED': return 'bg-red-500';
      case 'PENDING': return 'bg-blue-500';
      case 'TENTATIVE': return 'bg-orange-500';
      case 'CANCELLED': return 'bg-gray-400';
      default: return 'bg-slate-300';
    }
  };

  const fetchCalendarAssignments = React.useCallback(async () => {
    setCalendarLoading(true);
    try {
      const firstDay = new Date(calendarYear, calendarMonth, 1);
      const lastDay = new Date(calendarYear, calendarMonth + 1, 0);
      const startDate = firstDay.toISOString().split('T')[0];
      const endDate = lastDay.toISOString().split('T')[0];
      const params = new URLSearchParams({ startDate, endDate });
      if (selectedTeam !== 'all') params.append('teamId', selectedTeam);
      const apiBase = mode === 'shifts' ? '/api/shift-assignments' : '/api/pikett-assignments';
      const res = await authFetch(`${apiBase}?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setCalendarAssignments(data);
      }
    } catch {
    } finally {
      setCalendarLoading(false);
    }
  }, [calendarMonth, calendarYear, selectedTeam, mode, authFetch]);

  React.useEffect(() => {
    if (isReady && selectedView === 'calendar') {
      fetchCalendarAssignments();
    }
  }, [isReady, selectedView, fetchCalendarAssignments]);

  const { holidays, isUserOnHoliday } = useHolidays();
  const { shifts } = useShifts();
  const { piketts } = usePiketts();

  const [usersAvailability, setUsersAvailability] = useState<{
    available: any[];
    alreadyAssigned: any[];
    refused: any[];
    unavailable: Array<{ user: any; reason: string }>;
  }>({ available: [], alreadyAssigned: [], refused: [], unavailable: [] });
  const [checkingAvailability, setCheckingAvailability] = useState(false);

  // Check which users are OOF/busy on a date via getSchedule (delegated perms)
  const fetchUnavailableUsersForDate = async (
    date: string,
    userEmails: string[],
    windowStart = '08:00',
    windowEnd = '17:30'
  ): Promise<Map<string, { status: string; subject?: string; when?: string }>> => {
    const unavailableMap = new Map<string, { status: string; subject?: string; when?: string }>();

    try {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        return unavailableMap;
      }
      if (userEmails.length === 0) return unavailableMap;

      const batchSize = 20;
      for (let i = 0; i < userEmails.length; i += batchSize) {
        const batch = userEmails.slice(i, i + batchSize);

        const scheduleResponse = await fetch('https://graph.microsoft.com/v1.0/me/calendar/getSchedule', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'Prefer': 'outlook.timezone="Europe/Zurich"'
          },
          body: JSON.stringify({
            schedules: batch,
            // The shift window, not the whole day. Asking from 00:00 catches a
            // holiday that ended at midnight the night before — it touches the
            // first instant of the day and comes back as an absence, marking
            // someone out of office on a day their calendar is empty.
            startTime: {
              dateTime: `${date}T${windowStart}:00`,
              timeZone: 'Europe/Zurich'
            },
            endTime: {
              dateTime: `${date}T${windowEnd}:00`,
              timeZone: 'Europe/Zurich'
            },
            availabilityViewInterval: 60
          })
        });

        if (!scheduleResponse.ok) {
          continue;
        }

        const scheduleData = await scheduleResponse.json();

        if (!scheduleData.value) {
          continue;
        }

        for (const userSchedule of scheduleData.value) {
          const userEmail = (userSchedule.scheduleId || '').toLowerCase();

          const items = userSchedule.scheduleItems || [];

          // Only a real absence blocks a shift. Ordinary meetings do not: on a
          // normal day everyone has one, and counting them would leave nobody
          // available. A short "out of office" — a dentist appointment, say —
          // is a meeting too, so it takes a half day to count as one.
          const hours = (item: any) => {
            const start = new Date(item.start?.dateTime).getTime();
            const end = new Date(item.end?.dateTime).getTime();
            if (!start || !end || Number.isNaN(start) || Number.isNaN(end)) return 0;
            return (end - start) / 3600000;
          };
          const blockingOof = items.find(
            (item: any) => item.status === 'oof' && hours(item) >= MIN_OOF_HOURS
          );

          // Shorter out-of-office blocks ("Medical", 15:30-17:30) do not make
          // someone unavailable, but the admin must see them.
          const shortOof = items.filter((item: any) => item.status === 'oof');
          const hm = (v: string) => String(v || '').slice(11, 16);

          if (blockingOof) {
            unavailableMap.set(userEmail, { status: 'oof', subject: blockingOof.subject });
          } else if (shortOof.length > 0) {
            unavailableMap.set(userEmail, {
              status: 'partial',
              subject: shortOof[0].subject,
              when: shortOof.map((i: any) => `${hm(i.start?.dateTime)}-${hm(i.end?.dateTime)}`).join(', '),
            });
          } else if (items.length === 0 && userSchedule.availabilityView) {
            // Fallback when scheduleItems are absent: 3 marks out-of-office.
            // Code 2 (busy) is deliberately ignored — see above.
            const viewCodes = userSchedule.availabilityView.split('');
            // availabilityViewInterval is 60, so one slot is one hour.
            const oofHours = viewCodes.filter((c: string) => c === '3').length;
            if (oofHours >= MIN_OOF_HOURS) {
              unavailableMap.set(userEmail, { status: 'oof' });
            }
          }
        }
      }
    } catch (error) {
    }

    return unavailableMap;
  };

  const isUserWorkingOnDay = (user: any, date: string, shiftTime?: string): boolean => {
    if (!user.availability) return true;

    const dateObj = new Date(date);
    const dayOfWeek = dateObj.getDay();
    const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const dayName = dayNames[dayOfWeek];

    const dayAvailability = user.availability[dayName];
    if (!dayAvailability) return true;

    if (shiftTime) {
      const [hour] = shiftTime.split(':').map(Number);
      if (hour < 13) {
        return dayAvailability.morning === true;
      } else {
        return dayAvailability.afternoon === true;
      }
    }

    return dayAvailability.morning === true || dayAvailability.afternoon === true;
  };

  const getEligibleUsersForShift = (shift: any, excludeUserId?: string): any[] => {
    if (!users) return [];

    const activeUsers = users.filter(u => u.status === 'ACTIVE' || u.status === 'active');

    const teamUsers = activeUsers.filter(u =>
      u.teamId === shift.team?.id &&
      !(shift.excludedUserIds || []).includes(u.id) &&
      u.id !== excludeUserId
    );

    const includedUsers = activeUsers.filter(u =>
      (shift.includedUserIds || []).includes(u.id) &&
      u.id !== excludeUserId
    );

    const allEligible = [...teamUsers, ...includedUsers];
    const uniqueEligible = Array.from(new Map(allEligible.map(u => [u.id, u])).values());

    return uniqueEligible;
  };

  // What a pikett reassign can reach, day by day over Monday to Sunday: the
  // day held by the same person, a day nobody holds (deleted, refused,
  // cancelled), or a day someone else still holds — left out and named, so a
  // week-wide change never takes a day from another person silently.
  const pikettWeekLoaded = mode === 'shifts' || (!!resendingAssignment && pikettWeekFor === resendingAssignment.id);

  const pikettWeekPlan = useMemo(() => {
    if (!resendingAssignment || mode === 'shifts' || !pikettWeekLoaded) return [];
    const clicked = dayOf(resendingAssignment.date);
    const monday = mondayOf(clicked);
    const byDay = splitByDay(pikettWeekRows);
    const holderId = resendingAssignment.userId || null;
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map(day => {
      if (day === clicked) return { day, row: resendingAssignment, heldBy: null as any };
      const cur = byDay.get(day)?.current;
      if (!cur) return { day, row: virtualPikettRow(resendingAssignment.pikett, day), heldBy: null };
      if (cur.userId === holderId || !LIVE_STATUSES.has(cur.status)) return { day, row: cur, heldBy: null };
      return { day, row: includeHeldDays ? cur : null, heldBy: cur };
    });
  }, [resendingAssignment, pikettWeekRows, mode, pikettWeekLoaded, includeHeldDays]);

  const resendScopeRows = useMemo(() => {
    if (!resendingAssignment || mode === 'shifts') return [];
    const clicked = dayOf(resendingAssignment.date);
    if (resendScope === 'day') return [resendingAssignment];
    if (!pikettWeekLoaded) return [];
    return pikettWeekPlan
      .filter(p => p.row && (resendScope === 'week' || p.day >= clicked))
      .map(p => p.row);
  }, [resendingAssignment, pikettWeekPlan, resendScope, mode, pikettWeekLoaded]);

  React.useEffect(() => {
    setPikettWeekFor(null);
    if (!resendingAssignment || mode === 'shifts') { setPikettWeekRows([]); return; }
    const monday = mondayOf(dayOf(resendingAssignment.date));
    let stale = false;
    (async () => {
      try {
        const res = await authFetch(`/api/pikett-assignments?startDate=${monday}&endDate=${addDays(monday, 6)}`);
        const data = res.ok ? await res.json() : [];
        if (stale) return;
        setPikettWeekRows((Array.isArray(data) ? data : []).filter((a: any) =>
          a.pikettId === resendingAssignment.pikettId
        ));
        setPikettWeekFor(resendingAssignment.id);
      } catch {
        if (!stale) { setPikettWeekRows([]); setPikettWeekFor(resendingAssignment.id); }
      }
    })();
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resendingAssignment, mode]);

  React.useEffect(() => {
    if (!resendingAssignment) {
      setUsersAvailability({ available: [], alreadyAssigned: [], refused: [], unavailable: [] });
      return;
    }

    if (mode !== 'shifts' && resendScope !== 'day' && resendScopeRows.length === 0) {
      setCheckingAvailability(true);
      return;
    }
    let stale = false;

    const calculateAvailability = async () => {
      setCheckingAvailability(true);

      try {
        const normalizeDate = (dateVal: string | Date) => {
          const dt = new Date(dateVal);
          return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        };
        const isPikett = mode !== 'shifts';
        const shift = isPikett ? resendingAssignment.pikett : resendingAssignment.shift;
        // A pikett reassign can cover several days: someone is offered only if
        // free on all of them.
        const scopeRows = isPikett && resendScopeRows.length > 0 ? resendScopeRows : [resendingAssignment];
        const dates = isPikett
          ? scopeRows.map((r: any) => dayOf(r.date))
          : [normalizeDate(resendingAssignment.date)];
        const ownIds = new Set(scopeRows.map((r: any) => r.id));

        const eligibleUsers = getEligibleUsersForShift(shift);
        const eligibleEmails = eligibleUsers.filter(u => u.email).map(u => u.email);

        // Every row from the day before the first date to the day after the last.
        const firstDate = new Date(dates[0]);
        firstDate.setDate(firstDate.getDate() - 1);
        const lastDate = new Date(dates[dates.length - 1]);
        lastDate.setDate(lastDate.getDate() + 1);
        let dateAssignments = assignments;
        try {
          const res = await authFetch(`/api/${isPikett ? 'pikett' : 'shift'}-assignments?startDate=${normalizeDate(firstDate)}&endDate=${normalizeDate(lastDate)}`);
          if (res.ok) dateAssignments = await res.json();
        } catch {
          // Fall back on the list already loaded.
        }

        type Verdict = { kind: 'refused' | 'assigned' | 'unavailable' | 'partial' | 'available'; reason?: string };
        const evaluate = async (dateStr: string): Promise<Map<string, Verdict>> => {
          const out = new Map<string, Verdict>();
          const prev = new Date(dateStr); prev.setDate(prev.getDate() - 1);
          const next = new Date(dateStr); next.setDate(next.getDate() + 1);
          const prevDateStr = normalizeDate(prev);
          const nextDateStr = normalizeDate(next);
          const unavailableUsersMap = await fetchUnavailableUsersForDate(
            dateStr,
            eligibleEmails,
            // A pikett day starts at its handover hour and runs past midnight;
            // the rest of this date is what can be checked here.
            isPikett ? (shift?.startHour || '08:00').slice(0, 5) : (shift?.startTime || '08:00').slice(0, 5),
            isPikett ? '23:59' : (shift?.endTime || '17:30').slice(0, 5)
          );

          for (const user of eligibleUsers) {
            const cal = unavailableUsersMap.get(user.email?.toLowerCase());
            // Partly away: still offered, with the times, after those fully free.
            const partial: Verdict | null = cal?.status === 'partial'
              ? { kind: 'partial', reason: `${t('reasonOutOfOffice')} ${cal.when}` }
              : null;
            // A partial absence leads the reasons of someone set aside for
            // another one, so it never goes unseen.
            const unavailableBecause = (reason: string) =>
              out.set(user.id, { kind: 'unavailable', reason: partial ? `${partial.reason} · ${reason}` : reason });
            const refusedAssignment = dateAssignments.find(a =>
              normalizeDate(a.date) === dateStr &&
              a.userId === user.id &&
              (isPikett
                ? (a as any).pikettId === (resendingAssignment as any).pikettId
                : (a as any).shiftId === (resendingAssignment as any).shiftId) &&
              a.status === 'REFUSED'
            );
            if (refusedAssignment) { out.set(user.id, { kind: 'refused' }); continue; }

            const activeAssignmentToday = dateAssignments.find(a =>
              normalizeDate(a.date) === dateStr &&
              a.userId === user.id &&
              !ownIds.has(a.id) &&
              a.status !== 'REFUSED' &&
              a.status !== 'CANCELLED'
            );
            if (activeAssignmentToday) {
              out.set(user.id, {
                kind: 'assigned',
                reason: (activeAssignmentToday as any).shift?.name || (activeAssignmentToday as any).pikett?.name || 'Shift',
              });
              continue;
            }

            const canton = user.location || 'BE';
            if (isUserOnHoliday(canton, dateStr)) {
              const holidayForDate = holidays.find(h => normalizeDate(h.date) === dateStr && h.cantons.includes(canton));
              out.set(user.id, {
                kind: 'unavailable',
                reason: holidayForDate ? t('reasonHolidayWithName', { name: holidayForDate.name }) : t('reasonHoliday'),
              });
              continue;
            }

            // A pikett is on call around the clock, weekends included: working
            // days and adjacent days do not apply to it.
            if (!isPikett && !isUserWorkingOnDay(user, dateStr, shift?.startTime)) {
              // A global joker (workPercent 0) never "works today" — saying so
              // hides why they are really set aside.
              const isGlobalJoker = (user.workPercent ?? 100) === 0;
              unavailableBecause(isGlobalJoker ? t('ccJoker') : t('reasonNotWorkingToday'));
              continue;
            }

            // Reserve for this shift only: still pickable, but flagged as such.
            if (((shift as any)?.jokerUserIds || []).includes(user.id)) {
              unavailableBecause(t('jokerForShift'));
              continue;
            }

            if (cal?.status === 'oof') {
              out.set(user.id, { kind: 'unavailable', reason: t('reasonOutOfOffice') });
              continue;
            }

            if (!isPikett) {
              const consecutive = dateAssignments.filter(a => {
                const d = normalizeDate(a.date);
                return (d === prevDateStr || d === nextDateStr) &&
                  a.userId === user.id && a.status !== 'REFUSED' && a.status !== 'CANCELLED';
              });
              if (consecutive.length > 0) {
                const names = consecutive.map(a => (a as any).shift?.name || (a as any).pikett?.name || 'Shift').join(', ');
                unavailableBecause(t('reasonConsecutiveShift', { shifts: names }));
                continue;
              }
            }

            out.set(user.id, partial || { kind: 'available' });
          }
          return out;
        };

        const perDate: Array<[string, Map<string, Verdict>]> = [];
        for (const d of dates) perDate.push([d, await evaluate(d)]);

        // The worst day decides; the days are named when several are at stake.
        const rank = { refused: 4, assigned: 3, unavailable: 2, partial: 1, available: 0 } as const;
        const dayLabel = (d: string) =>
          new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
        const available: any[] = [];
        const alreadyAssigned: any[] = [];
        const refused: any[] = [];
        const unavailable: Array<{ user: any; reason: string }> = [];

        for (const user of eligibleUsers) {
          let worst: Verdict = { kind: 'available' };
          const badDays: string[] = [];
          const reasons = new Set<string>();
          for (const [d, verdicts] of perDate) {
            const v = verdicts.get(user.id) || { kind: 'available' as const };
            if (v.kind !== 'available') {
              badDays.push(dayLabel(d));
              if (v.reason) reasons.add(v.reason);
            }
            if (rank[v.kind] > rank[worst.kind]) worst = v;
          }
          const suffix = dates.length > 1 && badDays.length > 0 ? ` (${badDays.join(', ')})` : '';
          if (worst.kind === 'refused') refused.push(user);
          else if (worst.kind === 'assigned') alreadyAssigned.push({ ...user, _assignedShiftName: `${worst.reason}${suffix}` });
          else if (worst.kind === 'unavailable') unavailable.push({ user, reason: `${Array.from(reasons).join(', ')}${suffix}` });
          else if (worst.kind === 'partial') available.push({ ...user, _partialAbsence: `${Array.from(reasons).join(', ')}${suffix}` });
          else available.push(user);
        }
        // Fully free first.
        available.sort((a, b) => Number(!!a._partialAbsence) - Number(!!b._partialAbsence));

        if (!stale) setUsersAvailability({ available, alreadyAssigned, refused, unavailable });
      } catch (error) {
      } finally {
        if (!stale) setCheckingAvailability(false);
      }
    };

    calculateAvailability();
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resendingAssignment, assignments, users, mode, resendScopeRows, resendScope]);

  // Seed the dialog with two halves of the shift window, rounded to the hour
  // boundary in the middle, so the admin only adjusts what differs.
  // Anyone on the shift can be copied — availability is irrelevant for someone
  // who only watches the slot, so jokers and booked people are offered too.
  const ccCandidates = (assignment: any): any[] => {
    const item = mode === 'shifts' ? assignment?.shift : assignment?.pikett;
    if (!item || !users) return [];
    return users.filter((u: any) => {
      if (u.status !== 'ACTIVE' && u.status !== 'active') return false;
      const inTeam = u.teamId === item.teamId;
      const included = item.includedUserIds?.includes(u.id);
      const excluded = item.excludedUserIds?.includes(u.id);
      return (inTeam && !excluded) || included;
    });
  };

  const openResendDialog = async (assignment: any, scope: 'day' | 'rest' | 'week' = 'day') => {
    setResendScope(scope);
    setIncludeHeldDays(false);
    // Read the row back first: a sync may have dropped someone who declined
    // since this table was loaded, and prefilling from stale memory would
    // invite them all over again.
    setResendingAssignment(assignment);
    setResendCc((assignment as any).ccUserIds || []);
    // Fold the outsiders group back for each new dialog.
    setResendOutsidersOpen(false);
    setResendOutsiderSearch('');
    if (assignment._virtual) return;
    try {
      const apiBase = mode === 'shifts' ? '/api/shift-assignments' : '/api/pikett-assignments';
      const res = await authFetch(`${apiBase}/${assignment.id}`);
      if (res.ok) {
        const fresh = await res.json();
        if (Array.isArray(fresh?.ccUserIds)) setResendCc(fresh.ccUserIds);
      }
    } catch {
      // Keep the in-memory value; the selector stays editable.
    }
  };

  const openSplitDialog = (assignment: any) => {
    const start = (assignment.shift?.startTime || '08:00').slice(0, 5);
    const end = (assignment.shift?.endTime || '17:00').slice(0, 5);

    // An already split slot opens on its current segments, so the admin can
    // rearrange or add to them instead of starting from a blank two-way cut.
    if (assignment.segmentGroupId) {
      const existing = (assignments || [])
        .filter((a: any) => a.segmentGroupId === assignment.segmentGroupId)
        .sort((a: any, b: any) => (a.segmentIndex ?? 0) - (b.segmentIndex ?? 0))
        .map((a: any) => ({
          start: (a.segmentStart || start).slice(0, 5),
          end: (a.segmentEnd || end).slice(0, 5),
          userId: a.userId,
          ccUserIds: a.ccUserIds || [],
        }));
      if (existing.length >= 2) {
        setSplitSegments(existing);
        setSplittingAssignment(assignment);
        return;
      }
    }

    const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
    const toStr = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const mid = toStr(Math.round((toMin(start) + toMin(end)) / 2 / 30) * 30);
    setSplitSegments([
      { start, end: mid, userId: assignment.userId },
      { start: mid, end, userId: '' },
    ]);
    setSplittingAssignment(assignment);
  };

  const updateSegment = (index: number, patch: Partial<{ start: string; end: string; userId: string }>) => {
    setSplitSegments(prev => {
      const next = prev.map((s, i) => (i === index ? { ...s, ...patch } : s));
      // Keep the chain contiguous: moving a boundary shifts the next segment.
      if (patch.end !== undefined && index < next.length - 1) {
        next[index + 1] = { ...next[index + 1], start: patch.end };
      }
      if (patch.start !== undefined && index > 0) {
        next[index - 1] = { ...next[index - 1], end: patch.start };
      }
      return next;
    });
  };

  const addSegment = () => {
    setSplitSegments(prev => {
      const last = prev[prev.length - 1];
      const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
      const toStr = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const mid = toStr(Math.round((toMin(last.start) + toMin(last.end)) / 2 / 30) * 30);
      if (mid === last.start || mid === last.end) return prev;
      return [
        ...prev.slice(0, -1),
        { ...last, end: mid },
        { start: mid, end: last.end, userId: '' },
      ];
    });
  };

  const removeSegment = (index: number) => {
    setSplitSegments(prev => {
      if (prev.length <= 2) return prev;
      const next = prev.filter((_, i) => i !== index);
      // Close the gap left behind so coverage stays continuous.
      if (index === 0) next[0] = { ...next[0], start: prev[0].start };
      else next[index - 1] = { ...next[index - 1], end: prev[index].end };
      return next;
    });
  };

  const handleSplit = async () => {
    if (!splittingAssignment) return;
    if (splitSegments.some(s => !s.userId)) return;

    setSplitting(true);
    try {
      const d = new Date(splittingAssignment.date);
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

      // Cancel the Outlook invitations of this slot first — the split drops the
      // rows, and without this the events would stay orphaned in the calendars.
      // Ask the API for the slot rather than filtering the in-memory list: the
      // dashboard only holds the rows of the current date filter, so a split
      // outside that window would silently find nothing to cancel.
      const shiftId = splittingAssignment.shiftId;
      let sameSlot: any[] = [];
      try {
        const slotRes = await authFetch(
          `/api/shift-assignments?startDate=${dateStr}&endDate=${dateStr}`
        );
        if (!slotRes.ok) throw new Error('slot lookup failed');
        const slotData = await slotRes.json();
        const rows = Array.isArray(slotData) ? slotData : (slotData.assignments || []);
        sameSlot = rows.filter((a: any) =>
          a.shiftId === shiftId &&
          new Date(a.date).toDateString() === d.toDateString() &&
          a.outlookEventId
        );
      } catch {
        setActionMessage({ type: 'error', text: t('splitCancelError') });
        setSplitting(false);
        return;
      }

      if (sameSlot.length > 0) {
        const graphToken = await getAccessToken();
        if (!graphToken) {
          setActionMessage({ type: 'error', text: t('tokenError') });
          setSplitting(false);
          return;
        }
        const mailbox = splittingAssignment.shift?.senderMailbox || 'me';
        const failed: string[] = [];
        for (const a of sameSlot) {
          try {
            const del = await authFetch('/api/outlook/send-event', {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json', 'X-Graph-Token': graphToken },
              body: JSON.stringify({ mailbox, eventId: (a as any).outlookEventId }),
            });
            if (!del.ok) failed.push((a as any).id);
          } catch {
            failed.push((a as any).id);
          }
        }
        // Stop rather than split: leaving live invitations for a slot that no
        // longer exists is worse than not splitting at all.
        if (failed.length > 0) {
          setActionMessage({ type: 'error', text: t('splitCancelError') });
          setSplitting(false);
          setTimeout(() => setActionMessage(null), 8000);
          return;
        }
      }

      const res = await authFetch('/api/shift-assignments/split', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: dateStr,
          shiftId: splittingAssignment.shiftId,
          segments: splitSegments,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setActionMessage({ type: 'error', text: err?.error || t('splitError') });
      } else {
        // Send one invitation per segment, with that segment's own hours.
        const { assignments: createdSegments } = await res.json();
        const graphToken = await getAccessToken();
        const mailbox = splittingAssignment.shift?.senderMailbox || 'me';
        let sent = 0;
        const sendFailures: string[] = [];

        if (graphToken) {
          for (const segRow of createdSegments || []) {
            try {
              const [sh, sm] = segRow.segmentStart.split(':').map(Number);
              const [eh, em] = segRow.segmentEnd.split(':').map(Number);
              const segStart = new Date(d); segStart.setHours(sh, sm, 0, 0);
              const segEnd = new Date(d); segEnd.setHours(eh, em, 0, 0);
              if (segEnd <= segStart) segEnd.setDate(segEnd.getDate() + 1);

              const segCc = resolveCc((segRow as any).ccUserIds, users || []);
              const event = {
                subject: subjectWithCc(
                  `${splittingAssignment.shift?.name} - ${segRow.user.firstName} ${segRow.user.lastName}`,
                  segCc
                ),
                body: {
                  contentType: 'HTML',
                  content: `
                    <h2>${splittingAssignment.shift?.name}</h2>
                    <p><strong>${t('invitationEmailSchedule')}</strong> ${segRow.segmentStart} - ${segRow.segmentEnd}</p>
                    <p>${t('splitInviteNote')}</p>
                    <p style="background:#FEF3C7;border-left:4px solid #F59E0B;padding:8px 12px;margin-top:8px;">
                      ⚠️ Always choose <strong>"Send the response now"</strong> so we can track the status.
                    </p>
                  `,
                },
                start: { dateTime: localDateTime(segStart), timeZone: 'Europe/Zurich' },
                end: { dateTime: localDateTime(segEnd), timeZone: 'Europe/Zurich' },
                attendees: [
                  {
                    emailAddress: { address: segRow.user.email, name: `${segRow.user.firstName} ${segRow.user.lastName}` },
                    type: 'required',
                  },
                  ...ccAttendees(segCc),
                ],
                location: { displayName: 'Office' },
                isReminderOn: true,
                reminderMinutesBeforeStart: 1440,
                responseRequested: true,
                allowNewTimeProposals: false,
                showAs: 'busy',
                categories: ['Shift', splittingAssignment.shift?.name],
              };

              const sendRes = await authFetch('/api/outlook/send-event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Graph-Token': graphToken },
                body: JSON.stringify({ mailbox, event }),
              });

              if (!sendRes.ok) { sendFailures.push(segRow.id); continue; }

              const { eventId } = await sendRes.json();
              await authFetch(`/api/shift-assignments/${segRow.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ outlookEventId: eventId }),
              });
              sent++;
            } catch {
              sendFailures.push(segRow.id);
            }
          }
        }

        // The split itself succeeded; report separately if some invites failed
        // so the rows are not mistaken for unsent ones.
        setActionMessage(
          sendFailures.length > 0 || !graphToken
            ? { type: 'error', text: t('splitPartialSend', { sent, total: (createdSegments || []).length }) }
            : { type: 'success', text: t('splitSuccess', { count: splitSegments.length }) }
        );
        setSplittingAssignment(null);
        refresh();
      }
    } catch {
      setActionMessage({ type: 'error', text: t('splitError') });
    } finally {
      setSplitting(false);
      setTimeout(() => setActionMessage(null), 5000);
    }
  };

  const handleRemoveSplit = async (segmentGroupId: string, segment?: any) => {
    setSplitting(true);
    try {
      // Revoke the Outlook invitations before dropping the rows: once the
      // segments are gone the event ids are unreachable, and the attendees
      // would keep a meeting ShiftPilot no longer knows about.
      //
      // The rows come from the API by date, not from the table on screen: that
      // list is paginated and date-filtered, so a segment outside the current
      // view would silently keep its invitation.
      let siblings: any[] = [];
      if (segment?.date) {
        const dateStr = new Date(segment.date).toISOString().split('T')[0];
        try {
          const res = await authFetch(
            `/api/shift-assignments?startDate=${dateStr}&endDate=${dateStr}`
          );
          if (!res.ok) throw new Error('slot lookup failed');
          const data = await res.json();
          const rows = Array.isArray(data) ? data : (data.assignments || []);
          siblings = rows.filter(
            (a: any) => a.segmentGroupId === segmentGroupId && a.outlookEventId
          );
        } catch {
          setActionMessage({ type: 'error', text: t('splitCancelError') });
          setSplitting(false);
          return;
        }
      } else {
        siblings = (assignments || []).filter(
          (a: any) => a.segmentGroupId === segmentGroupId && a.outlookEventId
        );
      }
      if (siblings.length > 0) {
        const graphToken = await getAccessToken();
        if (graphToken) {
          const mailbox =
            segment?.shift?.senderMailbox || (siblings[0] as any)?.shift?.senderMailbox || 'me';
          for (const seg of siblings) {
            try {
              await authFetch('/api/outlook/send-event', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json', 'X-Graph-Token': graphToken },
                body: JSON.stringify({ mailbox, eventId: seg.outlookEventId }),
              });
            } catch {
            }
          }
        }
      }

      const res = await authFetch(`/api/shift-assignments/split?segmentGroupId=${segmentGroupId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setActionMessage({ type: 'success', text: t('splitRemoved') });
        refresh();
      } else {
        setActionMessage({ type: 'error', text: t('splitError') });
      }
    } catch {
      setActionMessage({ type: 'error', text: t('splitError') });
    } finally {
      setSplitting(false);
      setTimeout(() => setActionMessage(null), 5000);
    }
  };

  // Hand pikett days over to someone else: one invitation for the new holder
  // per run of days, the old holder's invitations cut back around them, and
  // the old rows kept as history (a refusal stays a refusal).
  const handlePikettReassign = async () => {
    if (!resendingAssignment || !selectedNewUser) return;
    setResending(true);
    try {
      const newUser = users?.find(u => u.id === selectedNewUser);
      if (!newUser) throw new Error(t('userNotFound'));
      const pikett = resendingAssignment.pikett;
      const rows = (resendScopeRows.length > 0 ? resendScopeRows : [resendingAssignment])
        .slice().sort((a: any, b: any) => dayOf(a.date).localeCompare(dayOf(b.date)));
      const days = rows.map((r: any) => dayOf(r.date));
      const cc = resolveCc(resendCc, users || []);
      const graphToken = await getAccessToken();
      if (!graphToken) throw new Error('No Graph access token');
      const headers = { 'Content-Type': 'application/json', 'X-Graph-Token': graphToken };
      const jsonHeaders = { 'Content-Type': 'application/json' };
      const mailbox = pikett?.senderMailbox || 'me';
      const nowIso = new Date().toISOString();

      // One invitation per run of consecutive days for the new holder.
      const eventByDay = new Map<string, string>();
      for (const range of contiguousRanges(days)) {
        const res = await authFetch('/api/outlook/send-event', {
          method: 'POST', headers,
          body: JSON.stringify({ mailbox, event: buildPikettEvent(pikett, newUser, cc, range) }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err?.graphError || err?.error || t('outlookSendError'));
        }
        const { eventId } = await res.json();
        range.forEach(d => eventByDay.set(d, eventId));
      }

      // Cut those days out of the invitations they sit in now, before the
      // rows point at the new one. Empty days have none.
      const detachOk = await detachPikettDays(
        rows.filter((r: any) => !r._virtual && r.outlookEventId && r.status !== 'CANCELLED'),
        graphToken
      );

      // Days the new holder already had keep their row; the others get one.
      const kept = rows.filter((r: any) => !r._virtual && r.userId === newUser.id);
      const handed = rows.filter((r: any) => r._virtual || r.userId !== newUser.id);

      for (const r of kept) {
        await authFetch(`/api/pikett-assignments/${r.id}`, {
          method: 'PATCH', headers: jsonHeaders,
          // A new invitation needs a new answer.
          body: JSON.stringify({
            outlookEventId: eventByDay.get(dayOf(r.date)), ccUserIds: resendCc, resentAt: nowIso,
            status: 'PENDING', respondedAt: null,
          }),
        });
      }

      if (handed.length > 0) {
        const createRes = await authFetch('/api/pikett-assignments', {
          method: 'POST', headers: jsonHeaders,
          body: JSON.stringify({
            assignments: handed.map((r: any) => ({
              date: dayOf(r.date), pikettId: pikett.id, userId: newUser.id, status: 'PENDING', ccUserIds: resendCc,
            })),
          }),
        });
        if (!createRes.ok) throw new Error(t('createError'));
        const created: any[] = ((await createRes.json()).assignments || [])
          .filter((a: any) => a.userId === newUser.id && a.pikettId === pikett.id);
        for (const old of handed) {
          const d = dayOf(old.date);
          const row = created.find(a => dayOf(a.date) === d);
          if (!row) continue;
          // An earlier cancelled row of the same person and day is reused
          // (one row per day and person), so it is reset as well.
          await authFetch(`/api/pikett-assignments/${row.id}`, {
            method: 'PATCH', headers: jsonHeaders,
            body: JSON.stringify({
              outlookEventId: eventByDay.get(d), ccUserIds: resendCc,
              status: 'PENDING', resent: false, resentAt: null, respondedAt: null,
              resentFromId: old._virtual ? null : old.id,
            }),
          });
        }
        // The rows taken over stay as history: a refusal stays a refusal.
        for (const old of handed.filter((r: any) => !r._virtual)) {
          await authFetch(`/api/pikett-assignments/${old.id}`, {
            method: 'PATCH', headers: jsonHeaders,
            body: JSON.stringify({
              resent: true, resentAt: nowIso,
              ...(LIVE_STATUSES.has(old.status) ? { status: 'CANCELLED' } : {}),
            }),
          });
        }
      }

      await refresh(); fetchCalendarAssignments();
      setActionMessage(detachOk
        ? { type: 'success', text: t('resendSuccess', { name: `${newUser.firstName} ${newUser.lastName}` }) }
        : { type: 'error', text: t('pikettDetachError') });
      setTimeout(() => setActionMessage(null), detachOk ? 5000 : 8000);
      setResendingAssignment(null);
      setSelectedNewUser(null);
    } catch (error) {
      setActionMessage({ type: 'error', text: error instanceof Error ? error.message : t('resendError') });
      setTimeout(() => setActionMessage(null), 5000);
    } finally {
      setResending(false);
    }
  };

  // Cancel or delete several pikett days at once. Cancelling touches only
  // days still live and keeps their rows as history; deleting removes the
  // rows. Either way each invitation is cut back once, not day by day.
  const runPikettBulk = async () => {
    if (!pikettBulk) return;
    const { kind, rows } = pikettBulk;
    const targets = kind === 'cancel'
      ? rows.filter(r => r.status === 'PENDING' || r.status === 'TENTATIVE' || r.status === 'ACCEPTED')
      : rows;
    setPikettBulkBusy(true);
    try {
      let outlookOk = true;
      const withEvent = targets.filter(r => r.outlookEventId && r.status !== 'CANCELLED');
      if (withEvent.length > 0) {
        const graphToken = await getAccessToken();
        outlookOk = graphToken ? await detachPikettDays(withEvent, graphToken) : false;
      }
      let done = 0;
      for (const r of targets) {
        const res = kind === 'cancel'
          ? await authFetch(`/api/pikett-assignments/${r.id}`, {
              method: 'PATCH', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'CANCELLED' }),
            })
          : await authFetch(`/api/pikett-assignments/${r.id}`, { method: 'DELETE' });
        if (res.ok) done++;
      }
      await refresh(); fetchCalendarAssignments();
      setSelectedPikettRows(new Set());
      setPikettBulk(null);
      setActionMessage(outlookOk
        ? { type: 'success', text: t('bulkDone', { count: done }) }
        : { type: 'error', text: t('pikettDetachError') });
      setTimeout(() => setActionMessage(null), outlookOk ? 5000 : 8000);
    } catch {
      setActionMessage({ type: 'error', text: t('deleteError') });
      setTimeout(() => setActionMessage(null), 5000);
    } finally {
      setPikettBulkBusy(false);
    }
  };

  const handleResend = async () => {
    if (!resendingAssignment || !selectedNewUser) return;
    if (mode !== 'shifts') return handlePikettReassign();

    setResending(true);

    try {
      const newUser = users?.find(u => u.id === selectedNewUser);
      if (!newUser) throw new Error(t('userNotFound'));
      const resendCcPeople = resolveCc(resendCc, users || []);

      const shiftOrPikett = mode === 'shifts' ? resendingAssignment.shift : resendingAssignment.pikett;
      const date = new Date(resendingAssignment.date);
      const itemName = shiftOrPikett.name;

      // A split segment keeps its own window: resending it must not hand the
      // replacement the whole shift.
      const seg = resendingAssignment as any;
      // A pikett day runs from its start hour to the same hour next day, not
      // midnight to midnight — otherwise whoever takes over gets the wrong window.
      const pikettHour = (shiftOrPikett.startHour || '08:00').slice(0, 5);
      const startTime = mode === 'shifts'
        ? (seg.segmentStart || shiftOrPikett.startTime || '00:00')
        : pikettHour;
      const endTime = mode === 'shifts'
        ? (seg.segmentEnd || shiftOrPikett.endTime || '23:59')
        : pikettHour;

      const [startHour, startMinute] = startTime.split(':');
      const [endHour, endMinute] = endTime.split(':');

      const startDateTime = new Date(date);
      startDateTime.setHours(parseInt(startHour), parseInt(startMinute), 0);

      const endDateTime = new Date(date);
      endDateTime.setHours(parseInt(endHour), parseInt(endMinute), 0);

      if (endDateTime <= startDateTime) {
        endDateTime.setDate(endDateTime.getDate() + 1);
      }

      const mailbox = shiftOrPikett.senderMailbox || 'me';

      const event = {
        subject: subjectWithCc(`${itemName} - ${newUser.firstName} ${newUser.lastName}`, resendCcPeople),
        body: {
          contentType: 'HTML',
          content: `
            <h2>${itemName}</h2>
            <p><strong>${t('invitationEmailDate')}</strong> ${date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
            <p><strong>${t('invitationEmailSchedule')}</strong> ${startTime} - ${endTime}</p>
            ${shiftOrPikett.description ? `<p><strong>${t('invitationEmailDescription')}</strong> ${shiftOrPikett.description}</p>` : ''}
            <hr>
            <p><em>${t('invitationSentFromDashboard')}</em></p>
          `
        },
        start: {
          dateTime: localDateTime(startDateTime),
          timeZone: 'Europe/Zurich'
        },
        end: {
          dateTime: localDateTime(endDateTime),
          timeZone: 'Europe/Zurich'
        },
        attendees: [
          {
            emailAddress: {
              address: newUser.email,
              name: `${newUser.firstName} ${newUser.lastName}`
            },
            type: 'required'
          },
          ...ccAttendees(resendCcPeople)
        ],
        location: {
          displayName: 'Office'
        },
        isReminderOn: true,
        reminderMinutesBeforeStart: 1440,
        responseRequested: true,
        allowNewTimeProposals: false,
        showAs: 'busy',
        categories: [mode === 'shifts' ? 'Shift' : 'Pikett', itemName]
      };

      const graphToken = await getAccessToken();
      if (!graphToken) throw new Error('No Graph access token');

      const outlookResponse = await authFetch('/api/outlook/send-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Graph-Token': graphToken },
        body: JSON.stringify({ mailbox, event })
      });

      if (!outlookResponse.ok) {
        const errorBody = await outlookResponse.json().catch(() => ({}));
        throw new Error(errorBody?.graphError || errorBody?.error || t('outlookSendError'));
      }

      const createdEvent = await outlookResponse.json();

      const apiBase = mode === 'shifts' ? '/api/shift-assignments' : '/api/pikett-assignments';

      const patchResponse = await authFetch(`${apiBase}/${resendingAssignment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resent: true,
          resentAt: new Date().toISOString()
        })
      });

      if (!patchResponse.ok) {
        throw new Error(t('updateError'));
      }

      // Carry the segment identity over, otherwise the replacement row would
      // land with segmentIndex NULL and cover the slot a second time.
      const assignmentPayload = mode === 'shifts'
        ? {
            date: resendingAssignment.date,
            shiftId: shiftOrPikett.id,
            userId: newUser.id,
            status: 'PENDING',
            ccUserIds: resendCc,
            ...(seg.segmentGroupId ? {
              segmentStart: seg.segmentStart,
              segmentEnd: seg.segmentEnd,
              segmentGroupId: seg.segmentGroupId,
              segmentIndex: seg.segmentIndex,
            } : {}),
          }
        : { date: resendingAssignment.date, pikettId: shiftOrPikett.id, userId: newUser.id, status: 'PENDING', ccUserIds: resendCc };

      const createResponse = await authFetch(apiBase, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignments: [assignmentPayload] })
      });

      if (!createResponse.ok) {
        throw new Error(t('createError'));
      }

      const createResult = await createResponse.json();
      const newAssignment = createResult.assignments?.find((a: any) => a.userId === newUser.id);

      // Resending to the same person hits the slot unique index, so the bulk
      // insert skips the duplicate and returns the row that was already there.
      // It is the same row we started from, which means there is no "previous"
      // assignment to point back at — linking it to itself would corrupt the
      // resend history that the dialog reads.
      const sameRow = newAssignment?.id === resendingAssignment.id;

      if (newAssignment) {
        await authFetch(`${apiBase}/${newAssignment.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            outlookEventId: createdEvent.eventId,
            ccUserIds: resendCc,
            // Same person: the row is the new invitation too. Its old answer no
            // longer applies, and it must stay resendable — it was not handed
            // to anyone else. resentAt keeps the trace.
            ...(sameRow
              ? { status: 'PENDING', respondedAt: null, resent: false }
              : { resentFromId: resendingAssignment.id }),
          })
        });
      }

      let detachFailed = false;
      if (resendingAssignment.outlookEventId && mode !== 'shifts') {
        detachFailed = !(await detachPikettDay(resendingAssignment, resendingAssignment.outlookEventId, graphToken));
        // The old row no longer has an invitation of its own; left syncable it
        // would keep reading the holder's answer to the rest of the week.
        if (!sameRow) {
          await authFetch(`${apiBase}/${resendingAssignment.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'CANCELLED' }),
          }).catch(() => null);
        }
      } else if (resendingAssignment.outlookEventId) {
        try {
          await authFetch('/api/outlook/send-event', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json', 'X-Graph-Token': graphToken },
            body: JSON.stringify({
              mailbox,
              eventId: resendingAssignment.outlookEventId
            })
          });
        } catch {
        }
      }

      await refresh(); fetchCalendarAssignments();

      if (detachFailed) {
        setActionMessage({ type: 'error', text: t('pikettDetachError') });
        setTimeout(() => setActionMessage(null), 8000);
        setResendingAssignment(null);
        setSelectedNewUser(null);
        return;
      }

      setActionMessage({
        type: 'success',
        text: t('resendSuccess', { name: `${newUser.firstName} ${newUser.lastName}` })
      });
      setTimeout(() => setActionMessage(null), 5000);

      setResendingAssignment(null);
      setSelectedNewUser(null);

    } catch (error) {
      setActionMessage({
        type: 'error',
        text: error instanceof Error ? error.message : t('resendError')
      });
      setTimeout(() => setActionMessage(null), 5000);
    } finally {
      setResending(false);
    }
  };

  const confirmDelete = async () => {
    if (!deletingAssignment) return;

    setDeleting(true);
    try {
      if (deletingAssignment.outlookEventId) {
        const graphToken = await getAccessToken();
        if (graphToken) {
          const mailbox = (mode === 'shifts' ? deletingAssignment.shift?.senderMailbox : deletingAssignment.pikett?.senderMailbox) || 'me';
          if (mode !== 'shifts') {
            if (!(await detachPikettDay(deletingAssignment, deletingAssignment.outlookEventId, graphToken))) {
              throw new Error(t('pikettDetachError'));
            }
          } else {
            try {
              await authFetch('/api/outlook/send-event', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json', 'X-Graph-Token': graphToken },
                body: JSON.stringify({ mailbox, eventId: deletingAssignment.outlookEventId })
              });
            } catch {
            }
          }
        }
      }

      const apiBase = mode === 'shifts' ? '/api/shift-assignments' : '/api/pikett-assignments';
      const res = await authFetch(`${apiBase}/${deletingAssignment.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(t('deleteError'));

      await refresh(); fetchCalendarAssignments();
      setDeletingAssignment(null);
      setActionMessage({ type: 'success', text: t('deleteSuccess') });
      setTimeout(() => setActionMessage(null), 5000);
    } catch (error) {
      setActionMessage({
        type: 'error',
        text: error instanceof Error ? error.message : t('deleteError')
      });
      setTimeout(() => setActionMessage(null), 5000);
    } finally {
      setDeleting(false);
    }
  };

  const syncOutlook = async () => {
    await triggerSync();
    await refresh();
    fetchCalendarAssignments();
  };

  const userStatsWithDetails = useMemo(() => {
    if (!userStats || !users) return [];

    return userStats.map(stat => {
      const user = users.find(u => u.id === stat.userId);
      const userAssignments = assignments.filter(a => a.userId === stat.userId);

      const itemMap = new Map<string, { name: string; color: string; total: number; accepted: number; pending: number; refused: number; cancelled: number }>();
      userAssignments.forEach(a => {
        const item = mode === 'shifts' ? (a as any).shift : (a as any).pikett;
        const key = item?.id || 'unknown';
        const entry = itemMap.get(key) || { name: item?.name || '?', color: item?.color || '#94a3b8', total: 0, accepted: 0, pending: 0, refused: 0, cancelled: 0 };
        entry.total++;
        if (a.status === 'ACCEPTED') entry.accepted++;
        else if (a.status === 'PENDING') entry.pending++;
        else if (a.status === 'REFUSED') entry.refused++;
        else if (a.status === 'CANCELLED') entry.cancelled++;
        itemMap.set(key, entry);
      });

      const userPiketts = piketts.filter(p => p.userId === stat.userId && p.status === 'ACTIVE');

      return {
        ...stat,
        user,
        assignments: userAssignments,
        shiftBreakdown: Array.from(itemMap.values()).sort((a, b) => b.total - a.total),
        pikettCount: userPiketts.length,
        pikettNames: userPiketts.map(p => p.name)
      };
    }).filter(stat => stat.user);
  }, [userStats, users, assignments, piketts, mode]);

  const filteredAssignments = useMemo(() => {
    let filtered = [...assignments];

    if (selectedUser !== 'all') {
      filtered = filtered.filter(a => a.userId === selectedUser);
    }

    if (selectedShift !== 'all') {
      filtered = filtered.filter(a =>
        mode === 'shifts' ? (a as any).shift?.id === selectedShift : (a as any).pikett?.id === selectedShift
      );
    }

    if (selectedStatus !== 'all') {
      filtered = filtered.filter(a => a.status === selectedStatus);
    }

    if (selectedDate) {
      filtered = filtered.filter(a => {
        const assignmentDate = new Date(a.date).toISOString().split('T')[0];
        return assignmentDate === selectedDate;
      });
    }

    if (selectedSender !== 'all') {
      filtered = filtered.filter(a =>
        selectedSender === 'none' ? !(a as any).sentById : (a as any).sentById === selectedSender
      );
    }

    if (sortByDate) {
      // A resend creates its own row, so createdAt is when that row went out.
      const key = (a: any) => new Date(sortField === 'sent' ? a.createdAt : a.date).getTime();
      filtered.sort((a, b) => sortByDate === 'asc' ? key(a) - key(b) : key(b) - key(a));
    }

    return filtered;
  }, [assignments, selectedUser, selectedShift, selectedStatus, selectedDate, selectedSender, sortByDate, sortField]);

  // Admins who sent something in the current list, for the "sent by" filter.
  const senders = useMemo(() => {
    const map = new Map<string, any>();
    let unknown = false;
    for (const a of assignments as any[]) {
      if (a.sentBy?.id) map.set(a.sentBy.id, a.sentBy);
      else unknown = true;
    }
    const list = Array.from(map.values())
      .sort((x, y) => `${x.lastName} ${x.firstName}`.localeCompare(`${y.lastName} ${y.firstName}`));
    return { list, unknown };
  }, [assignments]);

  // Piketts are listed by holder and week: the unit they are planned and
  // changed in.
  const pikettWeekGroups = useMemo((): PikettWeekGroup[] => {
    if (mode === 'shifts') return [];
    const groups = new Map<string, PikettWeekGroup>();
    for (const a of filteredAssignments as any[]) {
      const monday = mondayOf(dayOf(a.date));
      const key = `${a.pikettId}|${monday}`;
      if (!groups.has(key)) groups.set(key, { key, monday, pikett: a.pikett, rows: [] });
      groups.get(key)!.rows.push(a);
    }
    const list = Array.from(groups.values());
    for (const g of list) g.rows.sort((x, y) => dayOf(x.date).localeCompare(dayOf(y.date)));
    const dir = sortByDate === 'desc' ? -1 : 1;
    // Sorted on send date, a week counts from its latest row: the last time
    // anything in it went out.
    const sentAt = (g: PikettWeekGroup) => Math.max(...g.rows.map(r => new Date(r.createdAt).getTime()));
    return list.sort((x, y) =>
      (sortField === 'sent' ? dir * (sentAt(x) - sentAt(y)) : dir * x.monday.localeCompare(y.monday)) ||
      (x.pikett?.name || '').localeCompare(y.pikett?.name || ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredAssignments, mode, sortByDate, sortField]);

  const listLength = mode === 'shifts' ? filteredAssignments.length : pikettWeekGroups.length;

  const totalPages = useMemo(() => {
    return Math.ceil(listLength / itemsPerPage);
  }, [listLength, itemsPerPage]);

  const pagedPikettWeeks = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return pikettWeekGroups.slice(startIndex, startIndex + itemsPerPage);
  }, [pikettWeekGroups, currentPage, itemsPerPage]);

  const paginatedAssignments = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return filteredAssignments.slice(startIndex, endIndex);
  }, [filteredAssignments, currentPage, itemsPerPage]);

  const recentAssignments = paginatedAssignments;

  // Rows handed to someone else: another row points back at them.
  const handedOverIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of assignments as any[]) if (a.resentFromId) ids.add(a.resentFromId);
    return ids;
  }, [assignments]);

  // Every slot (date + shift or pikett) keeps a way to be resent: its live
  // rows not handed over, and in any case its most recent row — so a slot
  // whose replacement was deleted, or that everybody refused, never ends up
  // stuck without a Resend button.
  const resendableIds = useMemo(() => {
    const slots = new Map<string, any[]>();
    for (const a of assignments as any[]) {
      const key = mode === 'shifts'
        ? `${dayOf(a.date)}|${a.shiftId}|${a.segmentIndex ?? 0}`
        : `${dayOf(a.date)}|${a.pikettId}`;
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key)!.push(a);
    }
    const ids = new Set<string>();
    for (const rows of slots.values()) {
      // A live row always offers it — even one marked handed over, since
      // handing a slot back reuses the person's old row. Otherwise the most
      // recent row does.
      const live = rows.filter(a => LIVE_STATUSES.has(a.status));
      const standing = live.filter(a => !handedOverIds.has(a.id));
      const chosen = standing.length > 0 ? standing : live;
      if (chosen.length > 0) chosen.forEach(a => ids.add(a.id));
      else ids.add(rows.reduce((x, y) => new Date(y.createdAt) > new Date(x.createdAt) ? y : x).id);
    }
    return ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignments, handedOverIds, mode]);

  const getStatusBadge = (status: string) => {
    const configs = {
      ACCEPTED: { label: t('statusAccepted'), color: 'bg-green-100 text-green-800' },
      REFUSED: { label: t('statusRefused'), color: 'bg-red-100 text-red-800' },
      PENDING: { label: t('statusNoAnswer'), color: 'bg-blue-100 text-blue-800' },
      TENTATIVE: { label: t('statusTentative'), color: 'bg-orange-100 text-orange-800' },
      CANCELLED: { label: t('statusCancelled'), color: 'bg-gray-100 text-gray-800' }
    };

    const config = configs[status as keyof typeof configs] || configs.PENDING;
    return (
      <Badge className={`${config.color} border-0`}>
        {config.label}
      </Badge>
    );
  };

  const getStatusLabel = (status: string) => {
    const configs = {
      ACCEPTED: t('statusAccepted'),
      REFUSED: t('statusRefused'),
      PENDING: t('statusNoAnswer'),
      TENTATIVE: t('statusTentative'),
      CANCELLED: t('statusCancelled')
    };
    return configs[status as keyof typeof configs] || t('statusNoAnswer');
  };

  const downloadCsv = (content: string, filename: string) => {
    const blob = new Blob(['\ufeff' + content], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.setAttribute('href', URL.createObjectURL(blob));
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExport = () => {
    const date = new Date().toISOString().split('T')[0];
    if (selectedView === 'shifts') {
      const itemLabel = mode === 'shifts' ? t('shift') : t('pikett');
      const csv = [
        [t('user'), t('team'), itemLabel, t('schedule'), t('date'), t('status')].join(';'),
        ...assignments.map(a => {
          const item = mode === 'shifts' ? (a as any).shift : (a as any).pikett;
          const schedule = mode === 'shifts' ? `${item?.startTime} - ${item?.endTime}` : (item?.is24_7 ? '24/7' : '');
          return [
            `${a.user.firstName} ${a.user.lastName}`, a.user.team?.name || tCommon('noTeam'),
            item?.name || '', schedule,
            new Date(a.date).toLocaleDateString('fr-FR'), getStatusLabel(a.status)
          ].join(';');
        })
      ].join('\n');
      downloadCsv(csv, `dashboard_${mode}_${date}.csv`);
    } else {
      const csv = [
        [t('user'), t('team'), t('totalShifts'), t('accepted'), t('pending'), t('refused'), t('cancelled'), t('acceptanceRate'), t('shiftBreakdown'), 'Pikett'].join(';'),
        ...userStatsWithDetails.map(s => [
          `${s.user?.firstName} ${s.user?.lastName}`, s.user?.team?.name || tCommon('noTeam'),
          s.total, s.accepted, s.pending, s.refused, s.cancelled,
          `${s.total > 0 ? Math.round((s.accepted / s.total) * 100) : 0}%`,
          s.shiftBreakdown.map((sb: any) => `${sb.name}(${sb.accepted}/${sb.total})`).join(' | '),
          s.pikettNames.join(' | ')
        ].join(';'))
      ].join('\n');
      downloadCsv(csv, `dashboard_utilisateurs_${date}.csv`);
    }
  };

  const StatCard = ({ icon: Icon, title, value, change, color }: any) => (
    <Card className="bg-white border-0 shadow-sm hover:shadow-md transition-shadow duration-300">
      <CardContent className="p-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-slate-600 mb-1">{title}</p>
            <div className="flex items-baseline space-x-2">
              <p className={`text-3xl font-bold ${color}`}>{value}</p>
              {change !== undefined && change !== 0 && (
                <span className={`text-sm font-medium ${change > 0 ? 'text-green-600' : 'text-red-600'}`}>
                  {change > 0 ? '+' : ''}{change}%
                </span>
              )}
            </div>
          </div>
          <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${color.replace('text-', 'bg-').replace('-600', '-100')}`}>
            <Icon className={`w-6 h-6 ${color}`} />
          </div>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <Navigation />

      <main className="p-6 space-y-6">
        {/* Sync / action message */}
        {(syncMessage || actionMessage) && (() => {
          const msg = actionMessage || syncMessage;
          return (
            <Card className={`border-0 ${msg!.type === 'success' ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  {msg!.type === 'success' ? (
                    <CheckCircle className="w-5 h-5 text-green-600" />
                  ) : (
                    <AlertCircle className="w-5 h-5 text-red-600" />
                  )}
                  <p className={`text-sm font-medium ${msg!.type === 'success' ? 'text-green-800' : 'text-red-800'}`}>
                    {msg!.text}
                  </p>
                </div>
              </CardContent>
            </Card>
          );
        })()}

        {/* Connection/data error banner */}
        {error && !loading && (
          <Card className="bg-amber-50 border-amber-200">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <AlertCircle className="w-5 h-5 text-amber-600" />
                <p className="text-sm font-medium text-amber-800">
                  {tCommon('dataLoadError')}
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        <div className="flex flex-col md:flex-row md:items-center md:justify-between space-y-4 md:space-y-0">
          <div>
            <h1 className="text-3xl font-bold text-slate-800">{t('title')}</h1>
          </div>

          <div className="flex items-center space-x-3">
            <Tabs value={dateFilter} onValueChange={(v) => setDateFilter(v as any)} className="w-auto">
              <TabsList className="grid grid-cols-5 w-auto">
                <TabsTrigger value="7d" className="text-xs">{t('days7')}</TabsTrigger>
                <TabsTrigger value="30d" className="text-xs">{t('days30')}</TabsTrigger>
                <TabsTrigger value="90d" className="text-xs">{t('days90')}</TabsTrigger>
                <TabsTrigger value="180d" className="text-xs">{t('days180')}</TabsTrigger>
                <TabsTrigger value="all" className="text-xs">{t('allPeriod')}</TabsTrigger>
              </TabsList>
            </Tabs>

            <Select
              value={String(yearFilter)}
              onValueChange={(v) => setYearFilter(v === 'all' ? 'all' : Number(v))}
            >
              <SelectTrigger className="w-[110px] h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(() => {
                  // The loaded list only holds the selected year, so the
                  // neighbouring years are always offered: planning runs ahead
                  // into next year, and last year stays one click away.
                  const cy = new Date().getFullYear();
                  const years = new Set<number>([cy - 1, cy, cy + 1]);
                  if (typeof yearFilter === 'number') years.add(yearFilter);
                  for (const a of (assignments || [])) {
                    const y = new Date((a as any).date).getFullYear();
                    if (!Number.isNaN(y)) years.add(y);
                  }
                  return [...years].sort((x, y) => y - x).map(y => (
                    <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                  ));
                })()}
                <SelectItem value="all">{t('allYears')}</SelectItem>
              </SelectContent>
            </Select>

            <div className="flex items-center gap-2">
              <Button
                variant="default"
                size="sm"
                onClick={syncOutlook}
                disabled={syncing || loading}
                className="bg-blue-600 hover:bg-blue-700 text-white"
              >
                {syncing ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4 mr-2" />
                )}
                {syncing ? t('syncing') : t('sync')}
              </Button>
              <span className="text-xs text-slate-400">
                {Math.floor(nextSyncIn / 60)}:{String(nextSyncIn % 60).padStart(2, '0')}
              </span>
            </div>

            <Button variant="outline" size="sm" onClick={handleExport} className="hover:bg-secondary/20">
              <Download className="w-4 h-4 mr-2" />
              {tCommon('export')}
            </Button>
          </div>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <StatCard
            icon={CheckCircle}
            title={mode === 'shifts' ? t('shiftsAccepted') : t('pikettsAccepted')}
            value={stats.accepted}
            color="text-green-600"
          />
          <StatCard
            icon={XCircle}
            title={mode === 'shifts' ? t('shiftsRefused') : t('pikettsRefused')}
            value={stats.refused}
            color="text-red-600"
          />
          <StatCard
            icon={AlertCircle}
            title={mode === 'shifts' ? t('shiftsRefusedNotResent') : t('pikettsRefusedNotResent')}
            value={(stats as any).refusedNotResent ?? 0}
            color="text-amber-600"
          />
          <StatCard
            icon={Send}
            title={mode === 'shifts' ? t('shiftsResent') : t('pikettsResent')}
            value={(stats as any).resent ?? 0}
            color="text-purple-600"
          />
          <StatCard
            icon={Clock3}
            title={t('pending')}
            value={stats.pending}
            color="text-orange-600"
          />
          <StatCard
            icon={TrendingUp}
            title={mode === 'shifts' ? t('totalShifts') : t('totalPiketts')}
            value={stats.total}
            color="text-blue-600"
          />
        </div>

        {/* Mode toggle + Filter by team */}
        <Card className="bg-white border-0 shadow-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-4">
              <div className="flex items-center border rounded-lg">
                <Button
                  variant={mode === 'shifts' ? 'default' : 'ghost'}
                  size="sm"
                  onClick={() => setMode('shifts')}
                  className={mode === 'shifts' ? 'rounded-r-none' : 'rounded-r-none hover:bg-secondary/20'}
                >
                  {t('modeShifts')}
                </Button>
                <Button
                  variant={mode === 'pikett' ? 'default' : 'ghost'}
                  size="sm"
                  onClick={() => setMode('pikett')}
                  className={mode === 'pikett' ? 'rounded-l-none' : 'rounded-l-none hover:bg-secondary/20'}
                >
                  {t('modePikett')}
                </Button>
              </div>
              <div className="w-px h-6 bg-slate-200" />
              <Filter className="w-5 h-5 text-slate-600" />
              <span className="text-sm font-medium text-slate-700">{t('filterByTeam')}</span>
              <Select value={selectedTeam} onValueChange={setSelectedTeam}>
                <SelectTrigger className="w-auto">
                  <Network className="w-4 h-4 mr-2 text-slate-500" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full bg-gradient-to-r from-blue-400 to-purple-400"></div>
                      <span>{t('allTeams')}</span>
                    </div>
                  </SelectItem>
                  {teams.map(team => (
                    <SelectItem key={team.id} value={team.id}>
                      <div className="flex items-center gap-2">
                        <div
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: team.color }}
                        />
                        {team.name}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Tabs for different views */}
        <Tabs value={selectedView} onValueChange={(v) => setSelectedView(v as any)} className="space-y-4">
          <TabsList>
            <TabsTrigger value="shifts" className="flex items-center gap-2">
              <Calendar className="w-4 h-4" />
              {mode === 'shifts' ? t('recentShifts') : t('recentPiketts')}
            </TabsTrigger>
            <TabsTrigger value="users" className="flex items-center gap-2">
              <Users className="w-4 h-4" />
              {t('byUser')}
            </TabsTrigger>
            <TabsTrigger value="calendar" className="flex items-center gap-2">
              <Calendar className="w-4 h-4" />
              {t('calendarView')}
            </TabsTrigger>
          </TabsList>

          {/* Recent Shifts View */}
          <TabsContent value="shifts">
            <Card className="bg-white border-0 shadow-sm">
              <CardHeader>
                <div>
                  <CardTitle className="text-xl font-semibold text-slate-800">
                    {mode === 'shifts' ? t('recentShifts') : t('recentPiketts')}
                  </CardTitle>
                  <p className="text-sm text-slate-600 mt-1">
                    {mode === 'shifts' ? t('recentShiftsSubtitle') : t('recentPikettsSubtitle')}
                  </p>
                </div>

                {/* Filters */}
                <div className="mt-4 pt-4 border-t">
                  <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4">
                    {/* Filter by user */}
                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-slate-600">{t('userFilter')}</label>
                      <Select value={selectedUser} onValueChange={setSelectedUser}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder={t('allFilter')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('allFilter')}</SelectItem>
                          {users?.map(user => (
                            <SelectItem key={user.id} value={user.id}>
                              {user.firstName} {user.lastName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Filter by shift/pikett */}
                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-slate-600">
                        {mode === 'shifts' ? t('shiftFilter') : t('pikettFilter')}
                      </label>
                      <Select value={selectedShift} onValueChange={setSelectedShift}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder={t('allFilter')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('allFilter')}</SelectItem>
                          {mode === 'shifts'
                            ? shifts?.map(shift => (
                                <SelectItem key={shift.id} value={shift.id}>
                                  {shift.name}
                                </SelectItem>
                              ))
                            : piketts?.map(pikett => (
                                <SelectItem key={pikett.id} value={pikett.id}>
                                  {pikett.name}
                                </SelectItem>
                              ))
                          }
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Filter by date */}
                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-slate-600">{tCommon('date')}</label>
                      <DateField
                        placeholder={tCommon('datePlaceholder')}
                        value={selectedDate}
                        onChange={setSelectedDate}
                        className="w-full"
                      />
                    </div>

                    {/* Filter by status */}
                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-slate-600">{t('statusFilter')}</label>
                      <Select value={selectedStatus} onValueChange={setSelectedStatus}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder={t('allFilter')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('allFilter')}</SelectItem>
                          <SelectItem value="ACCEPTED">{t('statusAccepted')}</SelectItem>
                          <SelectItem value="REFUSED">{t('statusRefused')}</SelectItem>
                          <SelectItem value="PENDING">{t('statusNoAnswer')}</SelectItem>
                          <SelectItem value="TENTATIVE">{t('statusTentative')}</SelectItem>
                          <SelectItem value="CANCELLED">{t('statusCancelled')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Sort: the same choice as clicking the Date / Sent by headers */}
                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-slate-600">{t('sortBy')}</label>
                      <Select
                        value={sortByDate ? `${sortField}-${sortByDate}` : 'none'}
                        onValueChange={(v) => {
                          if (v === 'none') { setSortByDate(null); return; }
                          const [field, dir] = v.split('-') as ['date' | 'sent', 'asc' | 'desc'];
                          setSortField(field);
                          setSortByDate(dir);
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="sent-desc">{t('sortSentNewest')}</SelectItem>
                          <SelectItem value="sent-asc">{t('sortSentOldest')}</SelectItem>
                          <SelectItem value="date-asc">{t('sortDateAsc')}</SelectItem>
                          <SelectItem value="date-desc">{t('sortDateDesc')}</SelectItem>
                          <SelectItem value="none">{t('sortNone')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Filter by sender */}
                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-slate-600">{t('sentBy')}</label>
                      <Select value={selectedSender} onValueChange={setSelectedSender}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder={t('allFilter')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t('allFilter')}</SelectItem>
                          {senders.list.map((u: any) => (
                            <SelectItem key={u.id} value={u.id}>
                              {u.firstName} {u.lastName}
                            </SelectItem>
                          ))}
                          {senders.unknown && <SelectItem value="none">{t('senderUnknown')}</SelectItem>}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Reset button - aligned with Actions */}
                    <div className="flex flex-col gap-2">
                      <label className="text-xs font-medium text-slate-600 invisible">Actions</label>
                      <Button
                        variant="outline"
                        size="default"
                        onClick={resetFilters}
                        className="hover:bg-secondary/20 w-full"
                      >
                        <FilterX className="w-4 h-4 mr-2" />
                        {tCommon('resetFilters')}
                      </Button>
                    </div>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <div className="text-center py-12">
                    <Loader2 className="w-8 h-8 mx-auto mb-2 animate-spin text-blue-600" />
                    <p className="text-slate-500">{t('loadingShifts')}</p>
                  </div>
                ) : assignments.length === 0 ? (
                  <div className="text-center py-12">
                    <Send className="w-16 h-16 mx-auto mb-4 text-slate-300" />
                    <h3 className="text-lg font-medium text-slate-800 mb-2">
                      {mode === 'shifts' ? t('noShiftsSent') : t('noPikettsSent')}
                    </h3>
                    <p className="text-slate-600 mb-6">
                      {mode === 'shifts' ? t('noShiftsSentDesc') : t('noPikettsSentDesc')}
                    </p>
                    <Button className="bg-primary hover:bg-primary/90" onClick={() => window.location.href = '/planner'}>
                      <Calendar className="w-4 h-4 mr-2" />
                      {t('goToPlanner')}
                    </Button>
                  </div>
                ) : (
                  <>
                    {mode !== 'shifts' && selectedPikettRows.size > 0 && (() => {
                      const picked = (assignments as any[]).filter(a => selectedPikettRows.has(a.id));
                      return (
                        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
                          <span className="text-sm font-medium text-blue-900">{t('selectedDays', { count: picked.length })}</span>
                          <div className="ml-auto flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setPikettBulk({ kind: 'cancel', rows: picked })}
                              className="bg-white hover:bg-amber-50 hover:text-amber-700 hover:border-amber-300"
                            >
                              <XCircle className="w-4 h-4 mr-1.5" />{t('bulkCancel')}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setPikettBulk({ kind: 'delete', rows: picked })}
                              className="bg-white hover:bg-red-50 hover:text-red-600 hover:border-red-300"
                            >
                              <Trash2 className="w-4 h-4 mr-1.5" />{t('bulkDelete')}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setSelectedPikettRows(new Set())}
                              className="text-blue-800 hover:bg-blue-100"
                            >
                              {t('clearSelection')}
                            </Button>
                          </div>
                        </div>
                      );
                    })()}
                    <div className="overflow-x-auto">
                      {mode !== 'shifts' ? (
                        <PikettWeekTable
                          groups={pagedPikettWeeks}
                          selected={selectedPikettRows}
                          expanded={expandedPikettWeeks}
                          onToggleRow={(id) => setSelectedPikettRows(prev => {
                            const next = new Set(prev);
                            if (next.has(id)) next.delete(id); else next.add(id);
                            return next;
                          })}
                          onToggleRows={(ids, select) => setSelectedPikettRows(prev => {
                            const next = new Set(prev);
                            ids.forEach(id => (select ? next.add(id) : next.delete(id)));
                            return next;
                          })}
                          onToggleExpanded={(key) => setExpandedPikettWeeks(prev => {
                            const next = new Set(prev);
                            if (next.has(key)) next.delete(key); else next.add(key);
                            return next;
                          })}
                          onReassign={(row, scope) => openResendDialog(row, scope)}
                          onCancelRows={(rows) => setPikettBulk({ kind: 'cancel', rows })}
                          onDeleteRows={(rows) => setPikettBulk({ kind: 'delete', rows })}
                          onDeleteRow={(row) => setDeletingAssignment(row)}
                          renderStatus={getStatusBadge}
                          ccLabel={(row) => ((row.ccUserIds?.length ?? 0) > 0
                            ? `${t('ccWith')} ${joinNames(resolveCc(row.ccUserIds, users || []), '&')}`
                            : null)}
                          locale={locale}
                          onSort={toggleSort}
                          sortIcon={sortIcon}
                          labels={{
                            pikett: t('pikett'), holders: t('holders'), date: t('date'),
                            actions: t('actions'), sentBy: t('sentBy'), reassign: t('reassign'),
                            cancelWeek: t('cancelWeek'), deleteWeek: t('deleteWeek'), deleteDay: t('deleteDay'),
                            days: (count) => t('daysCount', { count }),
                            expand: t('showDays'), collapse: t('hideDays'), selectAll: t('selectAllOnPage'),
                            noHolder: t('noHolder'), replaces: (name) => t('replacesName', { name }),
                          }}
                        />
                      ) : (
                      <table className="w-full">
                        <thead>
                          <tr className="border-b border-slate-200">
                            <th className="text-left text-slate-600 font-medium py-3 px-2">{t('user')}</th>
                            <th className="text-left text-slate-600 font-medium py-3 px-2">{mode === 'shifts' ? t('shift') : t('pikett')}</th>
                            <th
                              className="text-left text-slate-600 font-medium py-3 px-2 cursor-pointer select-none group"
                              onClick={() => toggleSort('date')}
                            >
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 -mx-2 -my-1 rounded-md hover:bg-slate-100 transition-colors">
                                {t('date')}
                                {sortIcon('date')}
                              </span>
                            </th>
                            <th className="text-left text-slate-600 font-medium py-3 px-2">{t('status')}</th>
                            <th className="text-left text-slate-600 font-medium py-3 px-2">{t('actions')}</th>
                            <th
                              className="text-left text-slate-600 font-medium py-3 px-2 cursor-pointer select-none group"
                              onClick={() => toggleSort('sent')}
                            >
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 -mx-2 -my-1 rounded-md hover:bg-slate-100 transition-colors">
                                {t('sentBy')}
                                {sortIcon('sent')}
                              </span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {recentAssignments.map((assignment) => {
                            return (
                            <tr key={assignment.id} className={`border-b border-slate-100 hover:bg-slate-50 transition-colors ${
                              (assignment as any).resentFromId
                                ? 'border-l-3 border-l-amber-400 bg-amber-50/30'
                                // A segment is a resend too — the slot went back
                                // out, just split across several people.
                                : (assignment as any).segmentGroupId
                                  ? 'border-l-3 border-l-violet-400 bg-violet-50/30'
                                  : ''
                            }`}>
                              <td className="py-4 px-2">
                                <div className="flex items-center space-x-3">
                                  <div className="relative">
                                    <div className="w-10 h-10 bg-gradient-to-br from-slate-600 to-slate-700 rounded-full flex items-center justify-center">
                                      <span className="text-white text-sm font-medium">
                                        {assignment.user.firstName[0]}{assignment.user.lastName[0]}
                                      </span>
                                    </div>
                                    {(assignment as any).resentFromId ? (
                                      <div className="absolute -top-1 -right-1 w-5 h-5 bg-amber-500 rounded-full flex items-center justify-center">
                                        <RefreshCw className="w-3 h-3 text-white" />
                                      </div>
                                    ) : (assignment as any).segmentGroupId ? (
                                      <div className="absolute -top-1 -right-1 w-5 h-5 bg-violet-500 rounded-full flex items-center justify-center">
                                        <Scissors className="w-3 h-3 text-white" />
                                      </div>
                                    ) : null}
                                  </div>
                                  <div>
                                    <p className="font-medium text-slate-800">
                                      {assignment.user.firstName} {assignment.user.lastName}
                                    </p>
                                    <p className="text-xs text-slate-500">
                                      {assignment.user.team?.name || tCommon('noTeam')}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="py-4 px-2">
                                <div>
                                  <p className="font-medium text-slate-800">
                                    {mode === 'shifts' ? (assignment as any).shift?.name : (assignment as any).pikett?.name}
                                  </p>
                                  <p className="text-xs text-slate-500 flex items-center gap-1.5">
                                    {mode === 'shifts'
                                      ? ((assignment as any).segmentStart
                                          // A segment shows its own window, not the whole shift.
                                          ? `${(assignment as any).segmentStart} - ${(assignment as any).segmentEnd}`
                                          : `${(assignment as any).shift?.startTime} - ${(assignment as any).shift?.endTime}`)
                                      : (assignment as any).pikett?.is24_7 ? '24/7' : ''
                                    }
                                    {(assignment as any).segmentGroupId && (
                                      <Badge variant="outline" className="text-[10px] bg-violet-50 border-violet-200 text-violet-700 px-1 py-0">
                                        {t('splitBadge')} {(assignment as any).segmentIndex}
                                      </Badge>
                                    )}
                                    {((assignment as any).ccUserIds?.length ?? 0) > 0 && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] bg-sky-50 border-sky-200 text-sky-700 px-1 py-0"
                                        title={t('ccInCopyWith', {
                                          names: resolveCc((assignment as any).ccUserIds, users || [])
                                            .map((u: any) => `${u.firstName} ${u.lastName}`)
                                            .join(', '),
                                        })}
                                      >
                                        {t('ccWith')} {joinNames(resolveCc((assignment as any).ccUserIds, users || []), '&')}
                                      </Badge>
                                    )}
                                  </p>
                                </div>
                              </td>
                              <td className="py-4 px-2 text-slate-600">
                                {new Date(assignment.date).toLocaleDateString('fr-FR', {
                                  day: '2-digit',
                                  month: '2-digit',
                                  year: 'numeric'
                                })}
                              </td>
                              <td className="py-4 px-2">
                                {getStatusBadge(assignment.status)}
                              </td>
                              <td className="py-4 px-2">
                                <div className="flex items-center gap-2">
                                  {!resendableIds.has(assignment.id) ? (assignment.resent && (
                                    <Badge className="bg-orange-100 text-orange-700 border-orange-200 text-xs px-3 py-1.5">
                                      ✓ {t('resent')}
                                    </Badge>
                                  )) : (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => openResendDialog(assignment)}
                                      className="hover:bg-blue-50 hover:text-blue-600 hover:border-blue-300"
                                    >
                                      <Send className="w-4 h-4 mr-2" />
                                      {t('resend')}
                                    </Button>
                                  )}
                                  {mode === 'shifts' && (
                                    <>
                                      {/* Scissors always edits the cut. Removing one
                                          is a separate, clearly marked action. */}
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => openSplitDialog(assignment)}
                                        disabled={splitting}
                                        title={(assignment as any).segmentGroupId ? t('splitEdit') : t('splitShift')}
                                        className={(assignment as any).segmentGroupId
                                          ? 'hover:bg-violet-50 hover:text-violet-700 hover:border-violet-200 transition-colors'
                                          : 'hover:bg-green-50 hover:text-green-700 hover:border-green-200 transition-colors'}
                                      >
                                        <Scissors className="w-4 h-4" />
                                      </Button>
                                      {(assignment as any).segmentGroupId && (
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          onClick={() => handleRemoveSplit((assignment as any).segmentGroupId, assignment)}
                                          disabled={splitting}
                                          title={t('splitRemove')}
                                          className="hover:bg-amber-50/60 hover:text-amber-700 hover:border-amber-200 transition-colors"
                                        >
                                          <Undo2 className="w-4 h-4" />
                                        </Button>
                                      )}
                                    </>
                                  )}
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setDeletingAssignment(assignment)}
                                    className="hover:bg-red-100 hover:text-red-600 hover:border-red-300"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </Button>
                                </div>
                              </td>
                              <td className="py-4 px-2">
                                {(() => {
                                  const a = assignment as any;
                                  const stamp = (d: string) =>
                                    new Date(d).toLocaleString(locale, {
                                      day: '2-digit', month: '2-digit', year: 'numeric',
                                      hour: '2-digit', minute: '2-digit'
                                    });
                                  // Nothing at all to show: no sender recorded and never resent.
                                  if (!a.sentBy && !a.resentAt) {
                                    return <span className="text-xs text-slate-400">—</span>;
                                  }
                                  return (
                                    <div className="text-xs">
                                      {a.sentBy && (
                                        <p className="font-medium text-slate-700">
                                          {a.sentBy.firstName} {a.sentBy.lastName}
                                        </p>
                                      )}
                                      <p className="text-slate-500">{stamp(a.createdAt)}</p>
                                      {/* A resend to the same person updates this row instead of
                                          adding one, so the resend date is the only trace of it. */}
                                      {a.resentAt && (
                                        <p className="text-amber-700 flex items-center gap-1 mt-0.5">
                                          <RefreshCw className="w-3 h-3 flex-shrink-0" />
                                          {stamp(a.resentAt)}
                                        </p>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      )}
                    </div>

                    <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200 flex-wrap gap-3">
                      <div className="flex items-center gap-3">
                        <p className="text-sm text-slate-600">
                          {t('pageOf', { current: currentPage, total: totalPages })} • {t('results', { count: listLength })}
                        </p>
                        <div className="flex items-center gap-2">
                          <label className="text-xs text-slate-500">{t('perPage')}</label>
                          <Select
                            value={String(itemsPerPage)}
                            onValueChange={(v) => { setItemsPerPage(parseInt(v, 10)); setCurrentPage(1); }}
                          >
                            <SelectTrigger className="h-8 w-20 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="10">10</SelectItem>
                              <SelectItem value="25">25</SelectItem>
                              <SelectItem value="50">50</SelectItem>
                              <SelectItem value="100">100</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      {totalPages > 1 && (
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                            disabled={currentPage === 1}
                            className="hover:bg-secondary/20"
                          >
                            {t('previous')}
                          </Button>

                          <div className="flex items-center gap-1">
                            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                              let pageNum;
                              if (totalPages <= 5) {
                                pageNum = i + 1;
                              } else if (currentPage <= 3) {
                                pageNum = i + 1;
                              } else if (currentPage >= totalPages - 2) {
                                pageNum = totalPages - 4 + i;
                              } else {
                                pageNum = currentPage - 2 + i;
                              }

                              return (
                                <Button
                                  key={pageNum}
                                  variant={currentPage === pageNum ? "default" : "outline"}
                                  size="sm"
                                  onClick={() => setCurrentPage(pageNum)}
                                  className={currentPage === pageNum ? "bg-blue-600 hover:bg-blue-700" : "hover:bg-secondary/20"}
                                >
                                  {pageNum}
                                </Button>
                              );
                            })}
                          </div>

                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
                            disabled={currentPage === totalPages}
                            className="hover:bg-secondary/20"
                          >
                            {t('next')}
                          </Button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Per User View */}
          <TabsContent value="users">
            <Card className="bg-white border-0 shadow-sm">
              <CardHeader>
                <CardTitle className="text-xl font-semibold text-slate-800">
                  {t('shiftsByUser')}
                </CardTitle>
                <p className="text-sm text-slate-600 mt-1">
                  {t('shiftsByUserSubtitle')}
                </p>
              </CardHeader>
              <CardContent>
                {loading || usersLoading ? (
                  <div className="text-center py-12">
                    <Loader2 className="w-8 h-8 mx-auto mb-2 animate-spin text-blue-600" />
                    <p className="text-slate-500">{t('loadingStats')}</p>
                  </div>
                ) : userStatsWithDetails.length === 0 ? (
                  <div className="text-center py-12">
                    <Users className="w-16 h-16 mx-auto mb-4 text-slate-300" />
                    <h3 className="text-lg font-medium text-slate-800 mb-2">
                      {t('noDataAvailable')}
                    </h3>
                    <p className="text-slate-600">
                      {t('noDataAvailableDesc')}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {userStatsWithDetails.map((userStat) => (
                      <div key={userStat.userId} className="border border-slate-200 rounded-lg p-4">
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 bg-gradient-to-br from-slate-600 to-slate-700 rounded-full flex items-center justify-center">
                              <span className="text-white font-medium">
                                {userStat.user?.firstName[0]}{userStat.user?.lastName[0]}
                              </span>
                            </div>
                            <div>
                              <h4 className="font-semibold text-slate-800">
                                {userStat.user?.firstName} {userStat.user?.lastName}
                              </h4>
                              <p className="text-sm text-slate-600">
                                {userStat.user?.team?.name || tCommon('noTeam')}
                              </p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="text-2xl font-bold text-slate-800">{userStat.total}</p>
                            <p className="text-xs text-slate-500">{t('shiftsTotal')}</p>
                          </div>
                        </div>

                        {/* Status breakdown */}
                        <div className="grid grid-cols-4 gap-2 text-center">
                          <div className="p-1.5 bg-green-50 rounded">
                            <p className="text-lg font-semibold text-green-700">{userStat.accepted}</p>
                            <p className="text-xs text-green-600">{t('accepted')}</p>
                          </div>
                          <div className="p-1.5 bg-orange-50 rounded">
                            <p className="text-lg font-semibold text-orange-700">{userStat.pending}</p>
                            <p className="text-xs text-orange-600">{t('pending')}</p>
                          </div>
                          <div className="p-1.5 bg-red-50 rounded">
                            <p className="text-lg font-semibold text-red-700">{userStat.refused}</p>
                            <p className="text-xs text-red-600">{t('refused')}</p>
                          </div>
                          <div className="p-1.5 bg-gray-50 rounded">
                            <p className="text-lg font-semibold text-gray-700">{userStat.cancelled}</p>
                            <p className="text-xs text-gray-600">{t('cancelled')}</p>
                          </div>
                        </div>

                        {/* Shift details — donut rings */}
                        {userStat.shiftBreakdown.length > 0 && (
                          <div className="mt-3 pt-3 border-t border-slate-100">
                            <p className="text-xs font-medium text-slate-500 mb-2">{t('shiftDetails')}</p>
                            <div className="flex flex-wrap gap-3">
                              {userStat.shiftBreakdown.map((sb: any, idx: number) => {
                                const r = 16, stroke = 4, size = 44;
                                const circ = 2 * Math.PI * r;
                                const accPct = sb.total > 0 ? sb.accepted / sb.total : 0;
                                const penPct = sb.total > 0 ? sb.pending / sb.total : 0;
                                const refPct = sb.total > 0 ? sb.refused / sb.total : 0;
                                const accOff = circ * (1 - accPct);
                                const penOff = circ * (1 - penPct);
                                const refOff = circ * (1 - refPct);
                                const accRot = -90;
                                const penRot = -90 + accPct * 360;
                                const refRot = -90 + (accPct + penPct) * 360;
                                return (
                                  <div key={idx} className="flex flex-col items-center gap-1 min-w-[52px]">
                                    <div className="relative" style={{ width: size, height: size }}>
                                      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
                                        {/* Background ring */}
                                        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={stroke} />
                                        {/* Refused arc (red) — draw first (bottom layer) */}
                                        {sb.refused > 0 && (
                                          <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="#ef4444" strokeWidth={stroke}
                                            strokeDasharray={circ} strokeDashoffset={refOff} strokeLinecap="round"
                                            style={{ transform: `rotate(${refRot}deg)`, transformOrigin: 'center' }} />
                                        )}
                                        {/* Pending arc (orange) */}
                                        {sb.pending > 0 && (
                                          <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="#f59e0b" strokeWidth={stroke}
                                            strokeDasharray={circ} strokeDashoffset={penOff} strokeLinecap="round"
                                            style={{ transform: `rotate(${penRot}deg)`, transformOrigin: 'center' }} />
                                        )}
                                        {/* Accepted arc (green) — draw last (top layer) */}
                                        {sb.accepted > 0 && (
                                          <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="#22c55e" strokeWidth={stroke}
                                            strokeDasharray={circ} strokeDashoffset={accOff} strokeLinecap="round"
                                            style={{ transform: `rotate(${accRot}deg)`, transformOrigin: 'center' }} />
                                        )}
                                      </svg>
                                      {/* Center text */}
                                      <div className="absolute inset-0 flex items-center justify-center">
                                        <span className="text-[10px] font-semibold text-slate-700">{sb.accepted}/{sb.total}</span>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: sb.color }} />
                                      <span className="text-[10px] text-slate-600 truncate max-w-[60px]">{sb.name}</span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Pikett info */}
                        {userStat.pikettCount > 0 && (
                          <div className="mt-2 pt-2 border-t border-slate-100">
                            <div className="flex items-center gap-1.5">
                              <Badge className="bg-red-100 text-red-700 border-0 text-xs">
                                {t('pikettActive', { count: userStat.pikettCount })}
                              </Badge>
                              <span className="text-xs text-slate-500 truncate">
                                {userStat.pikettNames.join(', ')}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Calendar View */}
          <TabsContent value="calendar">
            <Card className="bg-white border-0 shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center gap-3">
                  {/* < Month Year > */}
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 hover:bg-green-100 hover:text-green-700"
                      onClick={() => {
                        if (calendarMonth === 0) { setCalendarMonth(11); setCalendarYear(y => y - 1); }
                        else setCalendarMonth(m => m - 1);
                      }}
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </Button>
                    <span className="text-sm font-medium text-slate-700 capitalize min-w-[140px] text-center select-none">
                      {new Date(calendarYear, calendarMonth).toLocaleDateString(locale, { month: 'long', year: 'numeric' })}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 hover:bg-green-100 hover:text-green-700"
                      onClick={() => {
                        if (calendarMonth === 11) { setCalendarMonth(0); setCalendarYear(y => y + 1); }
                        else setCalendarMonth(m => m + 1);
                      }}
                    >
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 hover:bg-green-50 hover:text-green-700 hover:border-green-200"
                    onClick={() => {
                      const today = new Date();
                      setCalendarMonth(today.getMonth());
                      setCalendarYear(today.getFullYear());
                    }}
                  >
                    {t('today')}
                  </Button>

                  {/* Legend on the same line, pushed to the right when there's space */}
                  <div className="flex items-center gap-3 text-xs text-slate-600 ml-auto flex-wrap">
                    <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-green-500 inline-block" /> {t('statusAccepted')}</span>
                    <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500 inline-block" /> {t('statusRefused')}</span>
                    <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500 inline-block" /> {t('statusNoAnswer')}</span>
                    <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-orange-500 inline-block" /> {t('statusTentative')}</span>
                    <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-gray-400 inline-block" /> {t('statusCancelled')}</span>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {calendarLoading ? (
                  <div className="text-center py-12">
                    <Loader2 className="w-8 h-8 mx-auto mb-2 animate-spin text-blue-600" />
                    <p className="text-slate-500">{t('loadingShifts')}</p>
                  </div>
                ) : (
                  <>
                    {/* Day headers */}
                    <div className="grid grid-cols-7 mb-1">
                      {[t('mon'), t('tue'), t('wed'), t('thu'), t('fri'), t('sat'), t('sun')].map(day => (
                        <div key={day} className="text-center text-xs font-medium text-slate-500 py-2">{day}</div>
                      ))}
                    </div>
                    {/* Calendar grid */}
                    <div className="grid grid-cols-7 border-t border-l">
                      {generateCalendarDays().map((day, idx) => {
                        if (!day) {
                          return <div key={`empty-${idx}`} className="border-b border-r bg-slate-50/50 min-h-[100px]" />;
                        }
                        const dateStr = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
                        const rawDayAssignments = calendarByDate[dateStr] || [];
                        // Hide non-ACCEPTED entries once the same shift/pikett has an ACCEPTED one that day
                        // Group per segment when the slot is split, otherwise one
                        // accepted segment would hide the others.
                        const slotKey = (a: any) => {
                          const itemId = mode === 'shifts' ? a.shiftId : a.pikettId;
                          return a.segmentIndex != null ? `${itemId}#${a.segmentIndex}` : itemId;
                        };
                        const acceptedItemIds = new Set(
                          rawDayAssignments
                            .filter((a: any) => a.status === 'ACCEPTED')
                            .map(slotKey)
                        );
                        const dayAssignments = rawDayAssignments.filter((a: any) => {
                          if (acceptedItemIds.has(slotKey(a))) {
                            return a.status === 'ACCEPTED';
                          }
                          return true;
                        });
                        const isWeekend = day.getDay() === 0 || day.getDay() === 6;
                        const isToday = dateStr === new Date().toISOString().split('T')[0];
                        const maxVisible = 3;

                        return (
                          <div
                            key={dateStr}
                            className={`border-b border-r min-h-[100px] p-1 cursor-pointer hover:bg-blue-50/50 transition-colors ${isWeekend ? 'bg-slate-50' : ''}`}
                            onClick={() => dayAssignments.length > 0 && setSelectedCalendarDay(dateStr)}
                          >
                            <div className={`text-xs font-medium mb-1 ${isToday ? 'bg-blue-600 text-white w-6 h-6 rounded-full flex items-center justify-center' : 'text-slate-600 px-1'}`}>
                              {day.getDate()}
                            </div>
                            <div className="space-y-0.5">
                              {dayAssignments.slice(0, maxVisible).map((a: any) => (
                                <div key={a.id} className="flex items-center gap-1 text-xs leading-tight truncate">
                                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${statusDotColor(a.status)}`} />
                                  {a.segmentGroupId && (
                                    <Scissors className="w-3 h-3 flex-shrink-0 text-violet-600" />
                                  )}
                                  <span className="truncate text-slate-700">
                                    {(mode === 'shifts' ? a.shift?.name : a.pikett?.name) || ''}
                                    {a.segmentStart ? ` ${a.segmentStart}-${a.segmentEnd}` : ''} — {a.user?.firstName} {a.user?.lastName}
                                  </span>
                                </div>
                              ))}
                              {dayAssignments.length > maxVisible && (
                                <div className="text-xs text-blue-600 font-medium px-1">
                                  {t('moreAssignments', { count: dayAssignments.length - maxVisible })}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>

      {/* Day detail dialog */}
      <Dialog open={!!selectedCalendarDay} onOpenChange={(open) => { if (!open) setSelectedCalendarDay(null); }}>
        <DialogContent className="sm:max-w-[550px] max-h-[90vh] flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle>
              {t('dayDetail', { date: selectedCalendarDay ? new Date(selectedCalendarDay + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '' })}
            </DialogTitle>
          </DialogHeader>
          <div className="pr-2 flex-1 min-h-0 overflow-y-auto overscroll-contain">
            {(() => {
              const raw = selectedCalendarDay ? (calendarByDate[selectedCalendarDay] || []) : [];
              // Group per segment when the slot is split, otherwise one accepted
              // segment would hide the others of the same shift.
              const slotKey = (a: any) => {
                const itemId = mode === 'shifts' ? a.shiftId : a.pikettId;
                return a.segmentIndex != null ? `${itemId}#${a.segmentIndex}` : itemId;
              };
              const acceptedIds = new Set(
                raw.filter((a: any) => a.status === 'ACCEPTED').map(slotKey)
              );
              const filtered = raw.filter((a: any) => {
                if (a.status === 'REFUSED' || a.status === 'CANCELLED') {
                  return !acceptedIds.has(slotKey(a));
                }
                return true;
              });
              return filtered.length === 0 ? (
                <div className="text-center py-8 text-slate-500">{t('noAssignmentsDay')}</div>
              ) : (
              <div className="space-y-2">
                {filtered.map((a: any) => (
                  <div key={a.id} className="flex items-center gap-3 p-3 border border-slate-200 rounded-lg">
                    <Avatar className="w-8 h-8 flex-shrink-0">
                      <AvatarFallback className="text-xs bg-gradient-to-br from-slate-600 to-slate-700 text-white">
                        {a.user?.firstName?.[0]}{a.user?.lastName?.[0]}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-sm text-slate-800 truncate flex items-center gap-1.5">
                        {a.segmentGroupId && (
                          <Scissors className="w-3 h-3 flex-shrink-0 text-violet-600" />
                        )}
                        {a.user?.firstName} {a.user?.lastName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {mode === 'shifts'
                          ? `${a.shift?.name} • ${a.segmentStart || a.shift?.startTime} - ${a.segmentEnd || a.shift?.endTime}`
                          : `${a.pikett?.name}${a.pikett?.is24_7 ? ' • 24/7' : ''}`}
                      </p>
                      {(a.ccUserIds?.length ?? 0) > 0 && (
                        <p className="text-xs text-sky-700 truncate">
                          {t('ccInCopyWith', {
                            names: resolveCc(a.ccUserIds, users || [])
                              .map((u: any) => `${u.firstName} ${u.lastName}`)
                              .join(', '),
                          })}
                        </p>
                      )}
                    </div>
                    {getStatusBadge(a.status)}
                  </div>
                ))}
              </div>
              );
            })()}
          </div>
        </DialogContent>
      </Dialog>

      {/* Resend modal */}
      <Dialog open={!!resendingAssignment} onOpenChange={(open) => {
        if (!open) {
          setResendingAssignment(null);
          setResendCc([]);
          setSelectedNewUser(null);
        }
      }}>
        <DialogContent className="sm:max-w-[900px] max-h-[88vh] flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle>{mode === 'shifts' ? t('resendTitle') : t('reassignTitle')}</DialogTitle>
            <DialogDescription>
              {mode === 'shifts'
                ? t('resendDescription', {
                    shift: resendingAssignment?.shift?.name || '',
                    date: resendingAssignment ? new Date(resendingAssignment.date).toLocaleDateString('fr-FR') : ''
                  })
                : t('reassignDescription', { pikett: resendingAssignment?.pikett?.name || '' })}
            </DialogDescription>
          </DialogHeader>

          {mode !== 'shifts' && resendingAssignment && (() => {
            const clicked = dayOf(resendingAssignment.date);
            const reachable = pikettWeekPlan.filter(p => p.row || p.heldBy);
            const reachableCount = (list: typeof pikettWeekPlan) =>
              list.filter(p => p.row || (includeHeldDays && p.heldBy)).length;
            const weekCount = reachableCount(reachable);
            const restCount = reachableCount(reachable.filter(p => p.day >= clicked));
            const options: Array<{ value: 'day' | 'rest' | 'week'; label: string }> = [
              { value: 'day', label: t('scopeDay', { date: new Date(`${clicked}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' }) }) },
              ...(restCount > 1 && restCount < weekCount ? [{ value: 'rest' as const, label: t('scopeRest', { count: restCount }) }] : []),
              ...(weekCount > 1 ? [{ value: 'week' as const, label: t('scopeWeek', { count: weekCount }) }] : []),
            ];
            const covered = resendScopeRows.map(r => dayOf(r.date)).sort();
            const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
            // Days someone else holds stay theirs unless the admin ticks them in.
            const heldElsewhere = resendScope === 'day' ? [] : pikettWeekPlan.filter(p =>
              p.heldBy && (resendScope === 'week' || p.day >= clicked));
            return (
              <div className="flex-shrink-0 mt-3 space-y-2">
                <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-1 gap-1">
                  {options.map(o => (
                    <button
                      key={o.value}
                      type="button"
                      onClick={() => { setResendScope(o.value); setSelectedNewUser(null); }}
                      aria-pressed={resendScope === o.value}
                      className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                        resendScope === o.value
                          ? 'bg-white text-blue-700 shadow-sm border border-blue-200'
                          : 'text-slate-600 hover:bg-white hover:text-slate-800'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                {heldElsewhere.length > 0 && (
                  <div className="space-y-1">
                    {!includeHeldDays && (
                      <p className="text-xs text-amber-700">
                        {heldElsewhere.map(p => t('scopeHeldBy', {
                          day: new Date(`${p.day}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' }),
                          name: `${p.heldBy.user?.firstName} ${p.heldBy.user?.lastName}`,
                        })).join(' · ')}
                      </p>
                    )}
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeHeldDays}
                        onChange={(e) => { setIncludeHeldDays(e.target.checked); setSelectedNewUser(null); }}
                        className="h-3.5 w-3.5 accent-blue-600"
                      />
                      {t('scopeIncludeHeld', {
                        days: heldElsewhere.map(p => `${new Date(`${p.day}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' })} (${p.heldBy.user?.firstName} ${p.heldBy.user?.lastName})`).join(', '),
                      })}
                    </label>
                  </div>
                )}
                {covered.length > 0 && (
                  <p className="text-xs text-slate-500">
                    {t('scopeDays', {
                      range: covered.length === 1 ? fmt(covered[0]) : `${fmt(covered[0])} → ${fmt(covered[covered.length - 1])}`,
                      count: covered.length,
                    })}
                  </p>
                )}
              </div>
            );
          })()}

          <div className="mt-4 pr-2 flex-1 min-h-0 overflow-y-auto overscroll-contain">
            {checkingAvailability ? (
              <div className="text-center py-8">
                <Loader2 className="w-8 h-8 mx-auto mb-2 animate-spin text-blue-600" />
                <p className="text-slate-500">{t('checkingAvailability')}</p>
              </div>
            ) : (
              <div className="space-y-5">
                {/* No eligible users */}
                {usersAvailability.available.length === 0 &&
                 usersAvailability.alreadyAssigned.length === 0 &&
                 usersAvailability.refused.length === 0 &&
                 usersAvailability.unavailable.length === 0 && (
                  <div className="text-center py-8">
                    <AlertCircle className="w-12 h-12 mx-auto mb-3 text-orange-400" />
                    <p className="text-slate-600">{t('noEligibleUsers')}</p>
                  </div>
                )}

                {/* Available users */}
                {usersAvailability.available.length > 0 && (
                  <div>
                    <h4 className="text-sm font-semibold text-green-700 mb-2 flex items-center gap-2 sticky top-0 bg-white/95 backdrop-blur-sm py-1 z-10">
                      <CheckCircle className="w-4 h-4" />
                      {t('availableCount', { count: usersAvailability.available.length })}
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {usersAvailability.available.map(user => (
                        <div
                          key={user.id}
                          onClick={() => setSelectedNewUser(user.id)}
                          className={`p-2.5 border rounded-lg cursor-pointer transition-all ${
                            selectedNewUser === user.id
                              ? 'border-blue-500 bg-blue-50 shadow-sm'
                              : 'border-slate-200 hover:border-blue-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <Avatar className="w-8 h-8">
                                <AvatarFallback className="text-xs bg-gradient-to-br from-green-600 to-green-700 text-white">
                                  {user.firstName[0]}{user.lastName[0]}
                                </AvatarFallback>
                              </Avatar>
                              <div>
                                <p className="font-medium text-slate-800">
                                  {user.firstName} {user.lastName}
                                </p>
                                <p className="text-xs text-slate-500">
                                  {user.team?.name || tCommon('noTeam')} • {user.email}
                                </p>
                                {user._partialAbsence && (
                                  <Badge variant="outline" className="mt-1 text-[11px] bg-yellow-50 border-yellow-300 text-yellow-800 whitespace-normal text-left">
                                    {user._partialAbsence}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            {selectedNewUser === user.id && (
                              <CheckCircle className="w-5 h-5 text-blue-600" />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Users already assigned today */}
                {usersAvailability.alreadyAssigned.length > 0 && (
                  <div>
                    <div className="border-t pt-3">
                      <h4 className="text-sm font-semibold text-orange-700 mb-2 flex items-center gap-2 sticky top-0 bg-white/95 backdrop-blur-sm py-1 z-10">
                        <AlertCircle className="w-4 h-4" />
                        ⚠️ {t('alreadyAssignedTodayWithCount', { count: usersAvailability.alreadyAssigned.length })}
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {usersAvailability.alreadyAssigned.map(user => {
                          return (
                            <div
                              key={user.id}
                              onClick={() => setSelectedNewUser(user.id)}
                              className={`p-2.5 border rounded-lg cursor-pointer transition-all ${
                                selectedNewUser === user.id
                                  ? 'border-blue-500 bg-blue-50 shadow-sm'
                                  : 'border-orange-200 bg-orange-50 hover:border-blue-300'
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-3 flex-1">
                                  <Avatar className="w-8 h-8">
                                    <AvatarFallback className="text-xs bg-orange-600 text-white">
                                      {user.firstName[0]}{user.lastName[0]}
                                    </AvatarFallback>
                                  </Avatar>
                                  <div className="flex-1">
                                    <p className="font-medium text-slate-800">
                                      {user.firstName} {user.lastName}
                                    </p>
                                    <p className="text-xs text-slate-500">
                                      {user.team?.name || tCommon('noTeam')}
                                    </p>
                                  </div>
                                  <Badge variant="outline" className="text-xs bg-white">
                                    {user._assignedShiftName || t('otherShift')}
                                  </Badge>
                                </div>
                                {selectedNewUser === user.id && (
                                  <CheckCircle className="w-5 h-5 text-blue-600 ml-2" />
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* Users who refused this shift (still selectable in case they change their mind) */}
                {usersAvailability.refused.length > 0 && (
                  <div>
                    <div className="border-t pt-3">
                      <h4 className="text-sm font-semibold text-slate-600 mb-2 flex items-center gap-2 sticky top-0 bg-white/95 backdrop-blur-sm py-1 z-10">
                        <XCircle className="w-4 h-4 text-slate-500" />
                        {t('refusedThisShift', { count: usersAvailability.refused.length })}
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {usersAvailability.refused.map(user => (
                          <div
                            key={user.id}
                            onClick={() => setSelectedNewUser(user.id)}
                            className={`p-2.5 border rounded-lg cursor-pointer transition-all ${
                              selectedNewUser === user.id
                                ? 'border-blue-500 bg-blue-50 shadow-sm'
                                : 'border-slate-200 bg-slate-50 hover:border-blue-300'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-3 flex-1">
                                <Avatar className="w-8 h-8">
                                  <AvatarFallback className="text-xs bg-slate-500 text-white">
                                    {user.firstName[0]}{user.lastName[0]}
                                  </AvatarFallback>
                                </Avatar>
                                <div className="flex-1">
                                  <p className="font-medium text-slate-700">
                                    {user.firstName} {user.lastName}
                                  </p>
                                  <p className="text-xs text-slate-400">
                                    {user.team?.name || tCommon('noTeam')}
                                  </p>
                                </div>
                                <Badge variant="outline" className="text-xs bg-white text-slate-500">
                                  {t('refused')}
                                </Badge>
                              </div>
                              {selectedNewUser === user.id && (
                                <CheckCircle className="w-5 h-5 text-blue-600 ml-2" />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Users with constraints */}
                {usersAvailability.unavailable.length > 0 && (
                  <div>
                    <div className="border-t pt-3">
                      <h4 className="text-sm font-semibold text-red-700 mb-2 flex items-center gap-2 sticky top-0 bg-white/95 backdrop-blur-sm py-1 z-10">
                        <XCircle className="w-4 h-4" />
                        {t('brokenConstraints', { count: usersAvailability.unavailable.length })}
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {usersAvailability.unavailable.map(({ user, reason }) => (
                          <div
                            key={user.id}
                            onClick={() => setSelectedNewUser(user.id)}
                            className={`p-2.5 border rounded-lg cursor-pointer transition-all ${
                              selectedNewUser === user.id
                                ? 'border-blue-500 bg-blue-50 shadow-sm'
                                : 'border-red-200 bg-red-50 hover:border-blue-300'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-3 flex-1">
                                <Avatar className="w-8 h-8">
                                  <AvatarFallback className="text-xs bg-red-600 text-white">
                                    {user.firstName[0]}{user.lastName[0]}
                                  </AvatarFallback>
                                </Avatar>
                                <div className="flex-1 min-w-0">
                                  <p className="font-medium text-slate-800">
                                    {user.firstName} {user.lastName}
                                    <span className="ml-1.5 text-xs font-normal text-slate-500">{user.team?.name || tCommon('noTeam')}</span>
                                  </p>
                                  {/* Reasons under the name, most important first, wrapping:
                                      nothing runs off the card. */}
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {String(reason).split(' · ').map((r, i) => (
                                      <Badge
                                        key={i}
                                        variant="outline"
                                        className={`text-[11px] whitespace-normal text-left ${r.startsWith(t('reasonOutOfOffice'))
                                          ? 'bg-yellow-50 border-yellow-300 text-yellow-800'
                                          : 'bg-white border-red-300 text-red-700'}`}
                                      >
                                        {r}
                                      </Badge>
                                    ))}
                                  </div>
                                </div>
                              </div>
                              {selectedNewUser === user.id && (
                                <CheckCircle className="w-5 h-5 text-blue-600 ml-2" />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Everyone else, for one-off cases. Folded away by default:
                    handing a shift to somebody outside the roster is the
                    exception, and it must not require editing the shift's
                    members, which would then have to be undone. */}
                {(() => {
                  const known = new Set<string>([
                    ...usersAvailability.available.map((u: any) => u.id),
                    ...usersAvailability.alreadyAssigned.map((u: any) => u.id),
                    ...usersAvailability.refused.map((u: any) => u.id),
                    ...usersAvailability.unavailable.map((x: any) => x.user.id),
                  ]);
                  const outsiders = (users || []).filter((u: any) =>
                    (u.status === 'ACTIVE' || u.status === 'active') &&
                    u.id !== resendingAssignment?.userId &&
                    !known.has(u.id)
                  );
                  if (outsiders.length === 0) return null;
                  const needle = resendOutsiderSearch.trim().toLowerCase();
                  const shown = needle
                    ? outsiders.filter((u: any) =>
                        `${u.firstName} ${u.lastName} ${u.email || ''} ${u.team?.name || ''}`
                          .toLowerCase().includes(needle))
                    : outsiders;
                  return (
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setResendOutsidersOpen(o => !o);
                          setResendOutsiderSearch('');
                        }}
                        className="w-full text-sm font-semibold text-slate-500 mb-2 flex items-center gap-2 hover:text-slate-700 transition-colors"
                      >
                        <ChevronRight className={`w-4 h-4 transition-transform ${resendOutsidersOpen ? 'rotate-90' : ''}`} />
                        {t('otherUsers')} ({outsiders.length})
                      </button>
                      {resendOutsidersOpen && (
                        <>
                          {outsiders.length > 5 && (
                            <div className="relative mb-2">
                              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                              <Input
                                value={resendOutsiderSearch}
                                onChange={(e) => setResendOutsiderSearch(e.target.value)}
                                placeholder={t('ccSearch')}
                                className="h-8 pl-8 text-sm"
                              />
                            </div>
                          )}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {shown.map((user: any) => (
                              <div
                                key={user.id}
                                onClick={() => setSelectedNewUser(user.id)}
                                className={`p-2.5 border rounded-lg cursor-pointer transition-all ${
                                  selectedNewUser === user.id
                                    ? 'border-blue-500 bg-blue-50 shadow-sm'
                                    : 'border-slate-200 hover:border-blue-300 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-3">
                                    <Avatar className="w-8 h-8">
                                      <AvatarFallback className="text-xs bg-slate-200 text-slate-600">
                                        {user.firstName[0]}{user.lastName[0]}
                                      </AvatarFallback>
                                    </Avatar>
                                    <div>
                                      <p className="font-medium text-slate-800">
                                        {user.firstName} {user.lastName}
                                      </p>
                                      <p className="text-xs text-slate-500">
                                        {user.team?.name || tCommon('noTeam')} • {user.email}
                                      </p>
                                    </div>
                                  </div>
                                  {selectedNewUser === user.id && (
                                    <CheckCircle className="w-5 h-5 text-blue-600" />
                                  )}
                                </div>
                              </div>
                            ))}
                            {shown.length === 0 && (
                              <p className="text-xs text-slate-400 text-center py-3">
                                {t('noSearchResult')}
                              </p>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-slate-200 flex-shrink-0">
            <CcSelector
              candidates={ccCandidates(resendingAssignment)}
              selectedIds={resendCc}
              onChange={setResendCc}
              label={t('ccLabel')}
              addLabel={t('ccAdd')}
              closeLabel={tCommon('close')}
              emptyLabel={t('ccEmpty')}
              jokerLabel={t('ccJoker')}
              searchLabel={t('ccSearch')}
              disabled={resending}
            />
          </div>

          <DialogFooter className="mt-6 flex-shrink-0">
            <Button
              variant="outline"
              onClick={() => {
                setResendingAssignment(null);
                setSelectedNewUser(null);
                setResendCc([]);
              }}
              disabled={resending}
              className="hover:bg-secondary/20"
            >
              <X className="w-4 h-4 mr-2" />
              {tCommon('cancel')}
            </Button>
            <Button
              onClick={handleResend}
              disabled={!selectedNewUser || resending}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {resending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {t('sending')}
                </>
              ) : (
                <>
                  <Send className="w-4 h-4 mr-2" />
                  {tCommon('confirm')}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Split shift modal */}
      <Dialog open={!!splittingAssignment} onOpenChange={(open) => {
        if (!open && !splitting) setSplittingAssignment(null);
      }}>
        <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Scissors className="w-5 h-5 text-green-600" />
              {t('splitTitle')}
            </DialogTitle>
          </DialogHeader>

          {splittingAssignment && (() => {
            const shiftStart = (splittingAssignment.shift?.startTime || '').slice(0, 5);
            const shiftEnd = (splittingAssignment.shift?.endTime || '').slice(0, 5);
            const eligible = getEligibleUsersForShift(splittingAssignment.shift);
            const covers =
              splitSegments.length > 0 &&
              splitSegments[0].start === shiftStart &&
              splitSegments[splitSegments.length - 1].end === shiftEnd;
            const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
            const longEnough = splitSegments.every(s => toMin(s.end) - toMin(s.start) >= 30);
            const allAssigned = splitSegments.every(s => !!s.userId);

            return (
              <div className="space-y-4">
                <p className="text-sm text-slate-600">
                  {splittingAssignment.shift?.name} — {t('splitOriginal')}: {shiftStart} → {shiftEnd}
                </p>

                <div className="space-y-2">
                  {splitSegments.map((seg, i) => (
                    <div
                      key={i}
                      className="p-2 rounded-lg bg-slate-50 border border-slate-200 hover:border-amber-200 hover:bg-amber-50/40 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                      <span className="w-6 h-6 flex items-center justify-center text-xs font-semibold text-amber-700 bg-amber-100 rounded-full flex-shrink-0">
                        {i + 1}
                      </span>
                      <Input
                        type="time"
                        value={seg.start}
                        disabled={i === 0}
                        onChange={(e) => updateSegment(i, { start: e.target.value })}
                        className="h-8 w-[92px] px-2 flex-shrink-0 tabular-nums disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                      <span className="text-slate-400 flex-shrink-0 text-sm">→</span>
                      <Input
                        type="time"
                        value={seg.end}
                        disabled={i === splitSegments.length - 1}
                        onChange={(e) => updateSegment(i, { end: e.target.value })}
                        className="h-8 w-[92px] px-2 flex-shrink-0 tabular-nums disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                      <Select
                        value={seg.userId}
                        onValueChange={(v) => updateSegment(i, { userId: v })}
                      >
                        {/* min-w-0 lets the trigger shrink instead of pushing the row past the dialog */}
                        <SelectTrigger className="h-8 flex-1 min-w-0 hover:bg-white transition-colors">
                          <SelectValue placeholder={t('splitAssignedTo')} />
                        </SelectTrigger>
                        <SelectContent>
                          {eligible.map((u: any) => (
                            <SelectItem key={u.id} value={u.id}>
                              {u.firstName} {u.lastName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {splitSegments.length > 2 ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 flex-shrink-0 text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                          onClick={() => removeSegment(i)}
                          title={t('splitRemoveSegment')}
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      ) : (
                        // Keep the columns aligned when no remove button shows.
                        <span className="w-8 flex-shrink-0" />
                      )}
                      </div>
                      <div className="mt-2 pl-8 pr-9">
                        <CcSelector
                          candidates={ccCandidates(splittingAssignment)}
                          selectedIds={seg.ccUserIds || []}
                          onChange={(ids) => updateSegment(i, { ccUserIds: ids } as any)}
                          label={t('ccLabel')}
                          addLabel={t('ccAdd')}
                          closeLabel={tCommon('close')}
                          emptyLabel={t('ccEmpty')}
                          jokerLabel={t('ccJoker')}
                                  searchLabel={t('ccSearch')}
                          disabled={splitting}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {splitSegments.length < 6 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={addSegment}
                    className="hover:bg-green-50 hover:text-green-700 hover:border-green-200 transition-colors"
                  >
                    + {t('splitAddSegment')}
                  </Button>
                )}

                {!covers && (
                  <p className="text-xs text-red-600">{t('splitCoverageError')}</p>
                )}
                {covers && !longEnough && (
                  <p className="text-xs text-red-600">{t('splitMinDuration')}</p>
                )}

                <p className="text-xs text-amber-700 bg-amber-50 border-l-2 border-amber-300 px-2 py-1.5 rounded">
                  {t('splitWarnOutlook')}
                </p>

                <DialogFooter>
                  <Button
                    variant="outline"
                    onClick={() => setSplittingAssignment(null)}
                    disabled={splitting}
                    className="hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors"
                  >
                    {tCommon('cancel')}
                  </Button>
                  <Button
                    onClick={handleSplit}
                    disabled={splitting || !covers || !longEnough || !allAssigned}
                    className="bg-primary hover:bg-primary/90"
                  >
                    {splitting
                      ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{tCommon('saving')}</>
                      : t('splitSave')}
                  </Button>
                </DialogFooter>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Pikett bulk cancel / delete */}
      <Dialog open={!!pikettBulk} onOpenChange={(open) => { if (!open && !pikettBulkBusy) setPikettBulk(null); }}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>
              {pikettBulk?.kind === 'cancel'
                ? t('bulkCancelTitle', { count: pikettBulk.rows.filter(r => ['PENDING', 'TENTATIVE', 'ACCEPTED'].includes(r.status)).length })
                : t('bulkDeleteTitle', { count: pikettBulk?.rows.length || 0 })}
            </DialogTitle>
            <DialogDescription>
              {pikettBulk?.kind === 'cancel' ? t('bulkCancelBody') : t('bulkDeleteBody')}
            </DialogDescription>
          </DialogHeader>
          {pikettBulk && (() => {
            const byHolder = new Map<string, { name: string; days: string[] }>();
            for (const r of pikettBulk.rows) {
              const k = `${r.pikett?.name}|${r.userId}`;
              if (!byHolder.has(k)) byHolder.set(k, { name: `${r.pikett?.name} · ${r.user?.firstName} ${r.user?.lastName}`, days: [] });
              byHolder.get(k)!.days.push(dayOf(r.date));
            }
            const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' });
            return (
              <ul className="max-h-60 overflow-y-auto space-y-2 text-sm">
                {Array.from(byHolder.values()).map(h => (
                  <li key={h.name} className="rounded-md border border-slate-200 px-3 py-2">
                    <p className="font-medium text-slate-800">{h.name}</p>
                    <p className="text-xs text-slate-500 capitalize">{h.days.sort().map(fmt).join(', ')}</p>
                  </li>
                ))}
              </ul>
            );
          })()}
          <DialogFooter>
            <Button variant="outline" disabled={pikettBulkBusy} onClick={() => setPikettBulk(null)}>
              {tCommon('cancel')}
            </Button>
            <Button
              onClick={runPikettBulk}
              disabled={pikettBulkBusy}
              className={pikettBulk?.kind === 'cancel' ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-red-600 hover:bg-red-700 text-white'}
            >
              {pikettBulkBusy
                ? <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                : pikettBulk?.kind === 'cancel' ? <XCircle className="w-4 h-4 mr-2" /> : <Trash2 className="w-4 h-4 mr-2" />}
              {pikettBulk?.kind === 'cancel' ? t('bulkCancel') : t('bulkDelete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation modal */}
      <Dialog open={!!deletingAssignment} onOpenChange={(open) => {
        if (!open && !deleting) {
          setDeletingAssignment(null);
        }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-600" />
              {t('deleteTitle')}
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-slate-700">
              {t('deleteDescription')}
            </p>
            {deletingAssignment && (
              <div className="mt-3 p-3 bg-red-50 rounded-lg border border-red-200">
                <p className="font-medium text-red-800">
                  {(mode === 'shifts' ? deletingAssignment.shift?.name : deletingAssignment.pikett?.name) || ''} — {deletingAssignment.user?.firstName} {deletingAssignment.user?.lastName}
                </p>
                <p className="text-sm text-red-600 mt-1">
                  {new Date(deletingAssignment.date).toLocaleDateString('fr-FR')}
                  {deletingAssignment.outlookEventId && ` • ${t('deleteWarningOutlookOnly')}`}
                </p>
                <p className="text-sm text-red-600 mt-1">
                  {t('deleteWarningDb')}
                </p>
              </div>
            )}
          </div>
          <div className="flex justify-end space-x-3">
            <Button
              variant="outline"
              onClick={() => setDeletingAssignment(null)}
              disabled={deleting}
              className="hover:bg-secondary/20"
            >
              {tCommon('cancel')}
            </Button>
            <Button
              onClick={confirmDelete}
              disabled={deleting}
              className="bg-red-600 hover:bg-red-700"
            >
              {deleting ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4 mr-2" />
              )}
              {tCommon('delete')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default function DashboardPageProtected() {
  return <ProtectedRoute><DashboardPage /></ProtectedRoute>;
}
