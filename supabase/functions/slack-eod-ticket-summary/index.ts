import { createClient } from 'npm:@supabase/supabase-js@2'

type TicketRow = {
  id: string
  status: string
  developer: string | null
  assigned_at: string | null
  created_at: string
  sla_due_at: string | null
  resolved_at: string | null
  reviewed_sla_override: string | null
}
type DeveloperRow = {
  name: string | null
  slack_user_id: string | null
}

const ADMIN_EMAIL = 'ncgtc.support@infoneo.in'
const RECIPIENTS = ['jatin', 'naveen gupta', 'somesh landge']
const PAGE_SIZE = 1000
const MAX_MESSAGE_CHARACTERS = 28000
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-slack-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'content-type': 'application/json' },
  })
}

function indiaDateKey(value: Date) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value)
  const part = (type: string) => parts.find((item) => item.type === type)?.value || ''
  return part('year') + '-' + part('month') + '-' + part('day')
}

function indiaWeekday(value: Date) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  }).format(value)
}

function escapeSlackText(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '\\|')
    .replaceAll(String.fromCharCode(96), '')
}

function getServiceKey() {
  const directKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (directKey) return directKey

  const keysValue = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (!keysValue) return ''

  try {
    const keys = JSON.parse(keysValue) as Record<string, string>
    return keys.default || ''
  } catch {
    return ''
  }
}

function slackMention(developer: string, mappings: Map<string, string>) {
  const slackUserId = mappings.get(developer.trim().toLowerCase())
  return slackUserId && /^[UW][A-Z0-9]+$/i.test(slackUserId)
    ? '<@' + slackUserId + '>'
    : escapeSlackText(developer)
}

function getActualSlaStatus(
  ticket: TicketRow,
  resolutionTimes: Map<string, string>,
  now: Date,
) {
  if (!ticket.sla_due_at) return 'Not classified'
  const dueAt = new Date(ticket.sla_due_at).getTime()
  if (!Number.isFinite(dueAt)) return 'Not classified'

  if (ticket.status === 'Resolved') {
    const resolvedAt = resolutionTimes.get(ticket.id)
    if (!resolvedAt) return 'Not classified'
    const resolvedTime = new Date(resolvedAt).getTime()
    if (!Number.isFinite(resolvedTime)) return 'Not classified'
    return resolvedTime <= dueAt ? 'Within SLA' : 'SLA Violated'
  }

  if (ticket.status === 'On Hold' || ticket.status === 'Business Pending') {
    return 'Within SLA'
  }
  return now.getTime() <= dueAt ? 'Within SLA' : 'SLA Violated'
}

function getReviewedSlaStatus(
  ticket: TicketRow,
  resolutionTimes: Map<string, string>,
  now: Date,
) {
  if (
    ticket.reviewed_sla_override === 'Within SLA' ||
    ticket.reviewed_sla_override === 'SLA Violated'
  ) {
    return ticket.reviewed_sla_override
  }
  return getActualSlaStatus(ticket, resolutionTimes, now)
}

function ticketsForDeveloperLines(
  groups: Map<string, TicketRow[]>,
  mappings: Map<string, string>,
  resolutionTimes: Map<string, string>,
  now: Date,
) {
  const developers = Array.from(groups.entries())
    .map(([developer, tickets]) => ({
      developer,
      tickets: tickets.sort((a, b) =>
        a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }),
      ),
    }))
    .sort((a, b) =>
      b.tickets.length - a.tickets.length ||
      a.developer.localeCompare(b.developer),
    )

  const lines: string[] = []
  const statusLabels = ['Within SLA', 'SLA Violated', 'Not classified']
  for (const [groupIndex, group] of developers.entries()) {
    lines.push((groupIndex + 1) + '. ' + slackMention(group.developer, mappings))
    const statusGroups = statusLabels
      .map((status) => ({
        status,
        tickets: group.tickets.filter(
          (ticket) => getReviewedSlaStatus(ticket, resolutionTimes, now) === status,
        ),
      }))
      .filter(({ tickets }) => tickets.length > 0)

    for (const { status, tickets } of statusGroups) {
      for (let start = 0; start < tickets.length; start += 40) {
        const ticketChunk = tickets.slice(start, start + 40)
        const ticketIds = ticketChunk.map((ticket) => escapeSlackText(ticket.id))
        const continuationLabel = start > 0 ? ' (continued)' : ''
        lines.push(
          '-' + status + continuationLabel + ' --> ' +
          ticketIds.join('    |    '),
        )
      }
    }
    if (groupIndex < developers.length - 1) lines.push('')
  }

  return lines
}
function splitMessages(prelude: string[], sections: string[][]) {
  const messages: string[] = []
  let currentLines = [...prelude]

  for (const sectionLines of sections) {
    const sectionHeading = sectionLines[0] || ''
    for (const [index, line] of sectionLines.entries()) {
      const currentLength = currentLines.join('\n').length
      if (
        currentLength + line.length + 1 > MAX_MESSAGE_CHARACTERS &&
        currentLines.length > prelude.length
      ) {
        messages.push(currentLines.join('\n'))
        currentLines = [...prelude]
        if (index === 0) {
          currentLines.push(line)
          continue
        }
        currentLines.push(sectionHeading, '_Continued_')
      }
      currentLines.push(line)
    }
  }

  if (currentLines.length > prelude.length || messages.length === 0) {
    messages.push(currentLines.join('\n'))
  }
  return messages
}
Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const expectedCronSecret = Deno.env.get('SLACK_CRON_SECRET')
  const suppliedCronSecret = request.headers.get('x-slack-cron-secret')
  const isScheduled = Boolean(expectedCronSecret && suppliedCronSecret === expectedCronSecret)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = getServiceKey()
  const webhookUrl = Deno.env.get('SLACK_WEBHOOK_URL')
  if (!supabaseUrl || !serviceKey || !webhookUrl) {
    return jsonResponse({ error: 'The Slack EOD update is not configured.' }, 500)
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  try {
    if (!isScheduled) {
      const accessToken = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
      if (!accessToken) return jsonResponse({ error: 'Sign in is required.' }, 401)

      const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(accessToken)
      if (authError || !authData.user) {
        return jsonResponse({ error: 'Your sign-in session could not be verified.' }, 401)
      }
      if ((authData.user.email || '').toLowerCase() !== ADMIN_EMAIL) {
        return jsonResponse({ error: 'Only the ticket administrator can send this update.' }, 403)
      }
    }

    const { data: settings, error: settingsError } = await supabaseAdmin
      .from('slack_notification_settings')
      .select('live_alerts_enabled')
      .eq('id', 1)
      .single()
    if (settingsError) throw settingsError
    if (!settings.live_alerts_enabled) {
      return isScheduled
        ? jsonResponse({ sent: false, reason: 'slack_alerts_off' })
        : jsonResponse({ error: 'Turn Slack alerts on before sending an EOD update.' }, 409)
    }

    const now = new Date()
    const todayKey = indiaDateKey(now)
    if (isScheduled) {
      const weekday = indiaWeekday(now)
      if (!['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(weekday)) {
        return jsonResponse({ sent: false, reason: 'outside_workweek' })
      }
      const { data: holiday, error: holidayError } = await supabaseAdmin
        .from('holidays')
        .select('holiday_date')
        .eq('holiday_date', todayKey)
        .limit(1)
        .maybeSingle()
      if (holidayError) throw holidayError
      if (holiday) return jsonResponse({ sent: false, reason: 'holiday' })
    }

    const { data: developerRows, error: developersError } = await supabaseAdmin
      .from('developers')
      .select('name, slack_user_id')
    if (developersError) throw developersError

    const developerMappings = new Map<string, string>()
    const activeDeveloperNames = new Set<string>()
    for (const row of (developerRows || []) as DeveloperRow[]) {
      const name = (row.name || '').trim()
      if (!name) continue
      activeDeveloperNames.add(name)
      if (row.slack_user_id) {
        developerMappings.set(name.toLowerCase(), row.slack_user_id.trim())
      }
    }

    const recipientMentions = RECIPIENTS.map((name) => {
      const slackUserId = developerMappings.get(name)
      return slackUserId && /^[UW][A-Z0-9]+$/i.test(slackUserId)
        ? '<@' + slackUserId + '>'
        : '@' + name
    }).join(', ')

    const allTickets: TicketRow[] = []
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await supabaseAdmin
        .from('tickets')
        .select('id, status, developer, assigned_at, created_at, sla_due_at, resolved_at, reviewed_sla_override')
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1)
      if (error) throw error
      const page = (data || []) as TicketRow[]
      allTickets.push(...page)
      if (page.length < PAGE_SIZE) break
    }

    const resolutionTimes = new Map<string, string>()
    for (const ticket of allTickets) {
      if (ticket.status === 'Resolved' && ticket.resolved_at) {
        resolutionTimes.set(ticket.id, ticket.resolved_at)
      }
    }

    const needsResolutionHistory = allTickets.some(
      (ticket) => ticket.status === 'Resolved' && !resolutionTimes.has(ticket.id),
    )
    if (needsResolutionHistory) {
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await supabaseAdmin
          .from('ticket_status_history')
          .select('ticket_id, changed_at')
          .eq('to_status', 'Resolved')
          .order('changed_at', { ascending: false })
          .order('ticket_id', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1)
        if (error) throw error

        const page = (data || []) as Array<{ ticket_id: string; changed_at: string }>
        for (const row of page) {
          if (!resolutionTimes.has(row.ticket_id)) {
            resolutionTimes.set(row.ticket_id, row.changed_at)
          }
        }
        if (page.length < PAGE_SIZE) break
      }
    }

    const openTickets = allTickets.filter(
      (ticket) => ticket.status === 'Open' || ticket.status === 'In Progress',
    )
    const todayTickets = new Map<string, TicketRow[]>()
    const backlogTickets = new Map<string, TicketRow[]>()
    for (const ticket of openTickets) {
      const assignedName = (ticket.developer || '').trim()
      const developer = assignedName && activeDeveloperNames.has(assignedName)
        ? assignedName
        : 'Unassigned'
      const assignedAt = ticket.assigned_at || ticket.created_at
      const assignedDate = assignedAt ? indiaDateKey(new Date(assignedAt)) : ''
      const target = assignedDate === todayKey ? todayTickets : backlogTickets
      const developerTickets = target.get(developer) || []
      developerTickets.push(ticket)
      target.set(developer, developerTickets)
    }

    const todayCount = Array.from(todayTickets.values()).reduce((sum, group) => sum + group.length, 0)
    const backlogCount = Array.from(backlogTickets.values()).reduce((sum, group) => sum + group.length, 0)
    const totalCount = todayCount + backlogCount
    const todayOnHoldTickets = allTickets.filter(
      (ticket) => ticket.status === 'On Hold' || ticket.status === 'Business Pending',
    )
    const todayOnHoldIds = todayOnHoldTickets
      .map((ticket) => ticket.id)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))

    const dateLabel = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(now)
    const monthLabel = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', month: 'short', year: 'numeric' }).format(now)
    const firstOfMonthKey = todayKey.slice(0, 7) + '-01'
    const currentMonthTickets = allTickets.filter((ticket) => {
      const assignedAt = ticket.assigned_at || ticket.created_at
      const assignedDate = assignedAt ? indiaDateKey(new Date(assignedAt)) : ''
      return assignedDate >= firstOfMonthKey && assignedDate <= todayKey
    })
    const currentMonthWithinCount = currentMonthTickets.filter(
      (ticket) =>
        ticket.status === 'Resolved' &&
        getReviewedSlaStatus(ticket, resolutionTimes, now) === 'Within SLA',
    ).length
    const currentMonthViolatedCount = currentMonthTickets.filter(
      (ticket) =>
        ticket.status === 'Resolved' &&
        getReviewedSlaStatus(ticket, resolutionTimes, now) === 'SLA Violated',
    ).length
    const currentMonthUnclassifiedCount =
      currentMonthTickets.length - currentMonthWithinCount - currentMonthViolatedCount
    const currentMonthResolvedCount =
      currentMonthTickets.length - currentMonthUnclassifiedCount
    const currentMonthCompliance = currentMonthResolvedCount > 0
      ? (currentMonthWithinCount / currentMonthResolvedCount) * 100
      : null
    const currentMonthShortfall = currentMonthCompliance === null
      ? null
      : Math.max(0, 95 - currentMonthCompliance)
    const currentMonthPenalty = currentMonthShortfall === null
      ? null
      : currentMonthShortfall === 0
        ? 0
        : currentMonthShortfall <= 1
          ? 1
          : currentMonthShortfall <= 3
            ? 3
            : currentMonthShortfall <= 5
              ? 5
              : currentMonthShortfall <= 6
                ? 7
                : currentMonthShortfall <= 8
                  ? 9
                  : 10

    const prelude = [
      'Hello ' + recipientMentions,
      'Find the DSR for tickets as on ' + dateLabel,
      '',
    ]
    const openSummaryLines = ['• *Total open tickets — ' + totalCount.toLocaleString() + '*', '']
    const todayLines = [
      '• *Today’s open tickets — ' + todayCount.toLocaleString() + '*',
      ...(todayCount
        ? ticketsForDeveloperLines(todayTickets, developerMappings, resolutionTimes, now)
        : ['_No tickets_']),
      '',
    ]
    const backlogLines = [
      '• *Backlog open tickets — ' + backlogCount.toLocaleString() + '*',
      ...(backlogCount
        ? ticketsForDeveloperLines(backlogTickets, developerMappings, resolutionTimes, now)
        : ['_No tickets_']),
      '',
    ]
    const onHoldLines = [
      '• *Business Pending / Onhold tickets (' + todayOnHoldIds.length.toLocaleString() + ')*',
      ...(todayOnHoldIds.length
        ? Array.from({ length: Math.ceil(todayOnHoldIds.length / 50) }, (_, index) =>
            todayOnHoldIds
              .slice(index * 50, (index + 1) * 50)
              .map(escapeSlackText)
              .join('    |    '),
          )
        : ['_No tickets_']),
      '',
    ]
    const monthlySlaLines = [
      '• *Current month SLA (' + monthLabel + ')*',
      'Within SLA - ' + currentMonthWithinCount.toLocaleString() +
        '   |   SLA violated - ' + currentMonthViolatedCount.toLocaleString() +
        '   |   Unresolved / Unclassified - ' + currentMonthUnclassifiedCount.toLocaleString() +
        '   |   Total Assigned tickets - ' + currentMonthTickets.length.toLocaleString() +
        '   |   Shortfall - ' +
        (currentMonthShortfall === null ? '—' : currentMonthShortfall.toFixed(2) + '%') +
        ' (' + (currentMonthPenalty === null ? '—' : currentMonthPenalty + '% penalty') + ')',
    ]

    const messages = splitMessages(prelude, [
      openSummaryLines,
      todayLines,
      backlogLines,
      onHoldLines,
      monthlySlaLines,
    ])
    let messagesSent = 0
    for (const message of messages) {
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: message }),
      })
      const responseText = await response.text()
      if (!response.ok || responseText.trim().toLowerCase() !== 'ok') {
        console.error('Slack EOD ticket update delivery failed:', response.status, responseText)
        return jsonResponse({ error: 'Slack could not deliver the EOD update.' }, 502)
      }
      messagesSent += 1
    }

    return jsonResponse({
      sent: true,
      today_count: todayCount,
      backlog_count: backlogCount,
      total_count: totalCount,
      messages_sent: messagesSent,
    })
  } catch (error) {
    console.error('Slack EOD ticket update failed:', error)
    return jsonResponse({ error: 'The Slack EOD update could not be prepared.' }, 500)
  }
})