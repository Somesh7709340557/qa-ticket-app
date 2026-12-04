import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
  'content-type': 'application/json',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  const authorization = request.headers.get('authorization') || ''
  const accessToken = authorization.replace(/^Bearer\s+/i, '')
  if (!accessToken || accessToken === authorization) {
    return jsonResponse({ error: 'Sign in as the ticket administrator to continue.' }, 401)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const secretKeysValue = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (!supabaseUrl || !secretKeysValue) {
    return jsonResponse({ error: 'Scheduler history cleanup is not configured.' }, 500)
  }

  let serviceKey = ''
  try {
    serviceKey = JSON.parse(secretKeysValue).default
  } catch {
    return jsonResponse({ error: 'Scheduler history cleanup is not configured.' }, 500)
  }
  if (!serviceKey) {
    return jsonResponse({ error: 'Scheduler history cleanup is not configured.' }, 500)
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { data: userData, error: userError } =
    await supabaseAdmin.auth.getUser(accessToken)
  if (userError || !userData.user) {
    return jsonResponse({ error: 'Your sign-in session is invalid. Please sign in again.' }, 401)
  }
  if (userData.user.email?.toLowerCase() !== 'ncgtc.support@infoneo.in') {
    return jsonResponse({ error: 'Only the ticket administrator can clear scheduler history.' }, 403)
  }

  try {
    const { data, error } = await supabaseAdmin.rpc('admin_clear_scheduler_history')
    if (error) {
      console.error('Scheduler history cleanup failed:', error.message)
      return jsonResponse({ error: 'Scheduler history could not be cleared. Check the setup SQL and function logs.' }, 500)
    }

    return jsonResponse({ deleted_run_records: Number(data) || 0 })
  } catch (error) {
    console.error(
      'Scheduler history cleanup failed:',
      error instanceof Error ? error.message : 'Unknown error',
    )
    return jsonResponse({ error: 'Scheduler history could not be cleared.' }, 500)
  }
})
