import { createClient } from 'npm:@supabase/supabase-js@2'

type SlackNotification = {
  id: number
  ticket_id: string
  event_type: 'ticket_assigned' | 'ticket_resolved' | 'status_changed' | 'sla_at_risk' | 'sla_violated'
  scheme: string | null
  developer: string | null
  priority: string | null
  from_status: string | null
  to_status: string | null
}

type TicketRow = {
  id: string
  status: string
  scheme: string | null
  developer: string | null
  priority: string | null
  sla_due_at: string | null
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function escapeSlackText(value: string | null | undefined) {
  return (value || '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function getIndiaParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const value = (type: string) => parts.find((part) => part.type === type)?.value || ''

  return {
    year: Number(value('year')),
    month: Number(value('month')),
    day: Number(value('day')),
  }
}

function formatIndiaDateKey(date: Date) {
  const { year, month, day } = getIndiaParts(date)
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function indiaLocalTimeToUtc(year: number, month: number, day: number, hour: number) {
  // India Standard Time is UTC+05:30 and does not observe daylight saving time.
  return Date.UTC(year, month - 1, day, hour) - 330 * 60_000
}

function getBusinessHoursBetween(
  startAt: Date,
  endAt: Date,
  holidays: Set<string>,
) {
  if (endAt <= startAt) return 0

  const startLocal = getIndiaParts(startAt)
  const endLocal = getIndiaParts(endAt)
  const startDay = Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day)
  const endDay = Date.UTC(endLocal.year, endLocal.month - 1, endLocal.day)
  let businessMilliseconds = 0

  for (let day = startDay; day <= endDay; day += 24 * 60 * 60 * 1000) {
    const localDate = new Date(day)
    const dayOfWeek = localDate.getUTCDay()
    const dateKey = formatIndiaDateKey(localDate)
    const isWorkingDay = dayOfWeek !== 0 && dayOfWeek !== 6 && !holidays.has(dateKey)
    if (!isWorkingDay) continue

    const year = localDate.getUTCFullYear()
    const month = localDate.getUTCMonth() + 1
    const date = localDate.getUTCDate()
    const workStart = indiaLocalTimeToUtc(year, month, date, 10)
    const workEnd = indiaLocalTimeToUtc(year, month, date, 18)
    const overlapStart = Math.max(startAt.getTime(), workStart)
    const overlapEnd = Math.min(endAt.getTime(), workEnd)

    if (overlapEnd > overlapStart) businessMilliseconds += overlapEnd - overlapStart
  }

  return businessMilliseconds / (60 * 60 * 1000)
}

function buildSlackMessage(
  notification: SlackNotification,
  developerSlackIds: Map<string, string>,
) {
  const normalizedDeveloper = (notification.developer || '').trim().toLowerCase()
  const rawSlackId = normalizedDeveloper ? developerSlackIds.get(normalizedDeveloper) : null
  const safeSlackId = rawSlackId && /^[UW][A-Z0-9]+$/i.test(rawSlackId)
    ? rawSlackId.toUpperCase()
    : null
  const developerMention = safeSlackId
    ? '<@' + safeSlackId + '>'
    : escapeSlackText(notification.developer)

  if (notification.event_type === 'ticket_resolved') {
    return [
      'Ticket — ' + escapeSlackText(notification.ticket_id),
      'Developer: ' + developerMention,
      'Remark: Resolved. Kindly confirm resolution with MLI / Business',
    ].join('\n')
  }

  const titleByEvent = {
    ticket_assigned: 'New ticket assigned',
    ticket_resolved: 'Ticket resolution',
    status_changed: 'Ticket status changed',
    sla_at_risk: 'SLA at risk',
    sla_violated: 'SLA violated',
  }
  let remark = 'Assigned ticket'

  if (notification.event_type === 'sla_at_risk') remark = 'Within 1 working hour of SLA deadline'
  if (notification.event_type === 'sla_violated') remark = 'SLA deadline passed'
  if (notification.event_type === 'status_changed') {
    remark = 'Status change: ' + (notification.from_status || '—') + ' → ' + (notification.to_status || '—')
  }

  return [
    '*' + titleByEvent[notification.event_type] + '*',
    '*Ticket ID:* ' + escapeSlackText(notification.ticket_id),
    '*Scheme:* ' + escapeSlackText(notification.scheme),
    '*Dev name:* ' + developerMention,
    '*Priority:* ' + escapeSlackText(notification.priority),
    '*Remark:* ' + escapeSlackText(remark),
  ].join('\n')
}

function buildAssignmentDmMessage(notification: SlackNotification) {
  return [
    '*A ticket has been assigned to you*',
    '*Ticket ID:* ' + escapeSlackText(notification.ticket_id),
    '*Scheme:* ' + escapeSlackText(notification.scheme),
    '*Priority:* ' + escapeSlackText(notification.priority),
    '*Remark:* Assigned ticket',
  ].join('\n')
}

async function sendSlackDirectMessage(
  token: string,
  userId: string,
  message: string,
) {
  const openResponse = await fetch('https://slack.com/api/conversations.open', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ users: userId }),
  })
  const openResult = await openResponse.json()
  if (!openResponse.ok || !openResult.ok || !openResult.channel?.id) {
    throw new Error('Slack could not open the developer DM: ' + (openResult.error || 'unknown error'))
  }

  const messageResponse = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      channel: openResult.channel.id,
      text: message,
    }),
  })
  const messageResult = await messageResponse.json()
  if (!messageResponse.ok || !messageResult.ok) {
    throw new Error('Slack could not send the developer DM: ' + (messageResult.error || 'unknown error'))
  }
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405)

  const expectedCronSecret = Deno.env.get('SLACK_CRON_SECRET')
  const suppliedCronSecret = request.headers.get('x-slack-cron-secret')
  if (!expectedCronSecret || suppliedCronSecret !== expectedCronSecret) {
    return jsonResponse({ error: 'Unauthorized' }, 401)
  }

  const slackWebhookUrl = Deno.env.get('SLACK_WEBHOOK_URL')
  const slackBotToken = Deno.env.get('SLACK_BOT_TOKEN')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const secretKeysValue = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (!slackWebhookUrl) return jsonResponse({ error: 'Slack notifier is not configured' }, 500)

  let body: { action?: string } = {}
  try {
    body = await request.json()
  } catch {
    // The scheduled call sends an empty JSON object.
  }

  if (body.action === 'test') {
    const testMessage = [
      '*QA Ticket Management Slack test*',
      '*Ticket ID:* QA-TEST-001',
      '*Scheme:* Demo',
      '*Dev name:* Test developer',
      '*Priority:* P2',
      '*Remark:* Sample integration test — no live ticket data',
    ].join('\n')

    try {
      const response = await fetch(slackWebhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: testMessage }),
      })
      if (!response.ok) return jsonResponse({ error: `Slack returned HTTP ${response.status}` }, 502)
      return jsonResponse({ test_sent: true })
    } catch (error) {
      console.error('Slack test message could not be delivered:', error)
      return jsonResponse({ error: 'Slack test message could not be delivered' }, 502)
    }
  }

  if (!supabaseUrl || !secretKeysValue) {
    console.error('Slack notifier is missing required Supabase configuration.')
    return jsonResponse({ error: 'Slack notifier is not configured' }, 500)
  }

  let supabaseSecretKey: string
  try {
    supabaseSecretKey = JSON.parse(secretKeysValue).default
  } catch {
    console.error('Supabase secret-key configuration could not be read.')
    return jsonResponse({ error: 'Slack notifier is not configured' }, 500)
  }
  if (!supabaseSecretKey) return jsonResponse({ error: 'Slack notifier is not configured' }, 500)

  const supabaseAdmin = createClient(supabaseUrl, supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  try {
    const { data: settings, error: settingsError } = await supabaseAdmin
      .from('slack_notification_settings')
      .select('activated_at, live_alerts_enabled')
      .eq('id', 1)
      .single()
    if (settingsError) throw settingsError
    if (!settings.live_alerts_enabled) return jsonResponse({ live_alerts_enabled: false })

    const [ticketResult, holidayResult] = await Promise.all([
      supabaseAdmin
        .from('tickets')
        .select('id, status, scheme, developer, priority, sla_due_at'),
      supabaseAdmin.from('holidays').select('holiday_date'),
    ])

    if (ticketResult.error) throw ticketResult.error
    if (holidayResult.error) throw holidayResult.error

    const now = new Date()
    const activationTime = new Date(settings.activated_at)
    const holidayDates = new Set<string>(
      (holidayResult.data || []).map((holiday) => holiday.holiday_date),
    )
    const slaEvents: Array<Record<string, string>> = []

    for (const ticket of (ticketResult.data || []) as TicketRow[]) {
      if (
        ticket.status === 'Resolved' ||
        ticket.status === 'On Hold' ||
        ticket.status === 'Business Pending' ||
        !ticket.sla_due_at
      ) continue

      const dueAt = new Date(ticket.sla_due_at)
      if (Number.isNaN(dueAt.getTime())) continue

      let eventType: 'sla_at_risk' | 'sla_violated' | null = null
      if (dueAt.getTime() <= now.getTime()) {
        // Do not send a burst of historic breach alerts when Slack is first enabled.
        if (dueAt.getTime() >= activationTime.getTime()) eventType = 'sla_violated'
      } else if (getBusinessHoursBetween(now, dueAt, holidayDates) <= 1) {
        eventType = 'sla_at_risk'
      }

      if (!eventType) continue
      slaEvents.push({
        ticket_id: ticket.id,
        event_type: eventType,
        dedupe_key: dueAt.toISOString(),
        scheme: ticket.scheme || '',
        developer: ticket.developer || '',
        priority: ticket.priority || '',
      })
    }

    if (slaEvents.length) {
      const { error } = await supabaseAdmin
        .from('slack_notification_outbox')
        .upsert(slaEvents, {
          onConflict: 'ticket_id,event_type,dedupe_key',
          ignoreDuplicates: true,
        })
      if (error) throw error
    }

    const { data: notifications, error: claimError } = await supabaseAdmin.rpc(
      'claim_slack_notifications',
      { p_limit: 25 },
    )
    if (claimError) throw claimError

    const claimedNotifications = (notifications || []) as SlackNotification[]
    const developerSlackIds = new Map<string, string>()
    if (claimedNotifications.length > 0) {
      const { data: developerMappings, error: developerMappingError } = await supabaseAdmin
        .from('developers')
        .select('name, slack_user_id')

      if (developerMappingError) {
        console.error('Could not load Slack developer IDs; sending names without mentions:', developerMappingError.message)
      } else {
        for (const developer of developerMappings || []) {
          if (developer.name && developer.slack_user_id) {
            developerSlackIds.set(developer.name.trim().toLowerCase(), developer.slack_user_id.trim())
          }
        }
      }
    }

    let delivered = 0
    let failed = 0
    for (const notification of claimedNotifications) {
      try {
        const { data: deliveryState, error: deliveryStateError } = await supabaseAdmin
          .from('slack_notification_outbox')
          .select('channel_delivered_at, dm_delivered_at')
          .eq('id', notification.id)
          .single()
        if (deliveryStateError) throw deliveryStateError

        if (!deliveryState.channel_delivered_at) {
          const response = await fetch(slackWebhookUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: buildSlackMessage(notification, developerSlackIds) }),
          })
          if (!response.ok) throw new Error('Slack returned HTTP ' + response.status)

          const { error: channelMarkError } = await supabaseAdmin
            .from('slack_notification_outbox')
            .update({ channel_delivered_at: new Date().toISOString() })
            .eq('id', notification.id)
          if (channelMarkError) throw channelMarkError
        }

        if (notification.event_type === 'ticket_assigned' && !deliveryState.dm_delivered_at) {
          const normalizedDeveloper = (notification.developer || '').trim().toLowerCase()
          const rawSlackId = normalizedDeveloper ? developerSlackIds.get(normalizedDeveloper) : null
          const slackUserId = rawSlackId && /^[UW][A-Z0-9]+$/i.test(rawSlackId)
            ? rawSlackId.toUpperCase()
            : null

          if (slackUserId) {
            if (!slackBotToken) throw new Error('Slack bot token is not configured for assignment DMs.')
            await sendSlackDirectMessage(
              slackBotToken,
              slackUserId,
              buildAssignmentDmMessage(notification),
            )

            const { error: dmMarkError } = await supabaseAdmin
              .from('slack_notification_outbox')
              .update({ dm_delivered_at: new Date().toISOString() })
              .eq('id', notification.id)
            if (dmMarkError) throw dmMarkError
          } else {
            console.warn('Slack assignment DM skipped because no valid Slack member ID is saved for developer:', notification.developer)
          }
        }

        const { error } = await supabaseAdmin.rpc('complete_slack_notification', {
          p_notification_id: notification.id,
        })
        if (error) throw error
        delivered += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Slack delivery failed'
        await supabaseAdmin.rpc('fail_slack_notification', {
          p_notification_id: notification.id,
          p_error: message,
        })
        console.error(`Slack notification ${notification.id} failed: ${message}`)
        failed += 1
      }
    }

    return jsonResponse({ checked: (ticketResult.data || []).length, delivered, failed })
  } catch (error) {
    console.error('Slack notification run failed:', error)
    return jsonResponse({ error: 'Slack notification run failed' }, 500)
  }
})
