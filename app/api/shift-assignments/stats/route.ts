import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { checkRateLimit, getClientIdentifier, RATE_LIMITS } from '@/lib/rateLimit';

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth instanceof NextResponse) return auth;
  const rl = checkRateLimit(getClientIdentifier(request), RATE_LIMITS.standard);
  if (rl) return rl;

  try {
    const { searchParams } = new URL(request.url);
    const dateFilter = searchParams.get('dateFilter');
    const teamId = searchParams.get('teamId');
    const rangeStart = searchParams.get('startDate');
    const rangeEnd = searchParams.get('endDate');

    const where: any = {};

    // A date range filters on the shift date, which is what a year selector
    // means: "show me 2027", not "show me what was sent in 2027". dateFilter
    // keeps filtering on createdAt, since it tracks sending activity.
    if (rangeStart && rangeEnd) {
      where.date = {
        gte: new Date(rangeStart),
        lte: new Date(rangeEnd),
      };
    } else if (dateFilter) {
      let startDate = new Date();
      if (dateFilter === '24h') {
        startDate.setHours(startDate.getHours() - 24);
      } else if (dateFilter === '7d') {
        startDate.setDate(startDate.getDate() - 7);
      } else if (dateFilter === '30d') {
        startDate.setDate(startDate.getDate() - 30);
      } else if (dateFilter === '90d') {
        startDate.setDate(startDate.getDate() - 90);
      } else if (dateFilter === '180d') {
        startDate.setDate(startDate.getDate() - 180);
      }

      where.createdAt = {
        gte: startDate
      };
    }

    const allAssignments = await prisma.shiftAssignment.findMany({
      where,
      include: {
        shift: {
          select: {
            teamId: true
          }
        }
      }
    });

    let assignments = allAssignments;
    if (teamId) {
      assignments = allAssignments.filter(a => a.shift.teamId === teamId);
    }

    const accepted = assignments.filter(a => a.status === 'ACCEPTED').length;
    const refused = assignments.filter(a => a.status === 'REFUSED').length;
    const pending = assignments.filter(a => a.status === 'PENDING').length;
    const tentative = assignments.filter(a => a.status === 'TENTATIVE').length;
    const cancelled = assignments.filter(a => a.status === 'CANCELLED').length;
    const total = assignments.length;

    // Track resend coverage: a REFUSED row is "handled" when another row exists
    // with resentFromId = this.id. Otherwise it's still waiting to be resent.
    const resentSourceIds = new Set(
      assignments
        .map(a => (a as any).resentFromId)
        .filter((v): v is string => !!v)
    );
    // Every resend leaves resentAt, including one to the same person, which
    // updates its row instead of adding one.
    const resent = assignments.filter(a => (a as any).resent === true || !!(a as any).resentAt).length;
    const refusedRows = assignments.filter(a => a.status === 'REFUSED');
    // A split flags the refusals it covered (resent, no successor row).
    const refusedNotResent = refusedRows.filter(a => !resentSourceIds.has(a.id) && !(a as any).resent).length;

    const userStats: any = {};
    assignments.forEach(assignment => {
      const userId = assignment.userId;
      if (!userStats[userId]) {
        userStats[userId] = {
          userId,
          total: 0,
          accepted: 0,
          refused: 0,
          pending: 0,
          tentative: 0,
          cancelled: 0
        };
      }
      userStats[userId].total++;
      userStats[userId][assignment.status.toLowerCase()]++;
    });

    // Same filtered set as userStats, so ?teamId= is honoured here too.
    const teamStats: any = {};
    assignments.forEach(assignment => {
      const tId = assignment.shift.teamId;
      if (!teamStats[tId]) {
        teamStats[tId] = {
          teamId: tId,
          total: 0,
          accepted: 0,
          refused: 0,
          pending: 0,
          tentative: 0,
          cancelled: 0
        };
      }
      teamStats[tId].total++;
      teamStats[tId][assignment.status.toLowerCase()]++;
    });

    return NextResponse.json({
      stats: {
        accepted,
        refused,
        pending,
        tentative,
        cancelled,
        total,
        resent,
        refusedNotResent,
      },
      userStats: Object.values(userStats),
      teamStats: Object.values(teamStats)
    });
  } catch (error) {
    return NextResponse.json(
      { error: 'Failed to fetch stats' },
      { status: 500 }
    );
  }
}
