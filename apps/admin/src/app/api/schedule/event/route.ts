import { NextResponse } from 'next/server'
import { CalendarWriteError, deleteGoogleEvent, updateGoogleEvent } from '@/lib/google'
import { createAdminClient } from '@/lib/supabase-admin'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { canEditAllSchedules } from '@/lib/scheduleEditors'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

/** ログイン中の人がこの予定を変更してよいか確かめて、予定と書き込みに使うクライアントを返す */
async function authorize(id: string) {
  const client = createServerSupabaseClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return { error: fail('ログインし直してください', 401) }

  const admin = createAdminClient()
  const [{ data: me }, { data: event }] = await Promise.all([
    admin.from('profiles').select('role, is_active').eq('id', user.id).maybeSingle(),
    admin.from('events').select('id, google_event_id, assigned_user_id').eq('id', id).maybeSingle(),
  ])
  if (!me?.is_active) return { error: fail('権限がありません', 403) }
  if (!event) return { error: fail('予定が見つかりません。画面を読み込み直してください', 404) }

  const all = canEditAllSchedules(user.id, me.role)
  const gid = event.google_event_id as string | null
  if (gid && !all && event.assigned_user_id !== user.id && !gid.startsWith(`${user.id}:`)) {
    return { error: fail('この予定を変更する権限がありません', 403) }
  }
  // 全員分を直せる人以外は、これまでどおりデータベースの権限（自分の予定のみ）に従う
  return { gid, db: all || gid ? admin : client }
}

const caught = (e: unknown) => {
  if (e instanceof CalendarWriteError) return fail(e.message, 400)
  console.error('schedule event change failed', e)
  return fail('保存に失敗しました', 500)
}

export async function PATCH(req: Request) {
  const body = await req.json() as {
    id: string; title: string; event_date: string; start_time: string; end_time: string
    category?: string; notes?: string | null; assigned_user_id?: string
  }
  if (!body.title?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(body.event_date) || !/^\d{2}:\d{2}/.test(body.start_time)) {
    return fail('件名・日付・時刻を入力してください', 400)
  }
  if (body.end_time < body.start_time) return fail('終了は開始より後の時刻にしてください', 400)

  try {
    const auth = await authorize(body.id)
    if ('error' in auth) return auth.error

    const basic = { title: body.title, event_date: body.event_date, start_time: body.start_time, end_time: body.end_time }
    // Googleの予定は、担当・カテゴリ・メモを同期で決めているため、件名と日時だけを変える
    if (auth.gid) await updateGoogleEvent(auth.gid, basic)
    const changes = auth.gid ? basic : {
      ...basic, category: body.category, notes: body.notes,
      ...(body.assigned_user_id ? { assigned_user_id: body.assigned_user_id } : {}),
    }
    const { data, error } = await auth.db.from('events').update(changes).eq('id', body.id).select('id')
    if (error) throw error
    if (!data?.length) return fail('この予定を編集する権限がありません', 403)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return caught(e)
  }
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get('id') ?? ''
  try {
    const auth = await authorize(id)
    if ('error' in auth) return auth.error

    if (auth.gid) await deleteGoogleEvent(auth.gid)
    const { data, error } = await auth.db.from('events').delete().eq('id', id).select('id')
    if (error) throw error
    if (!data?.length) return fail('この予定を削除する権限がありません', 403)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return caught(e)
  }
}
