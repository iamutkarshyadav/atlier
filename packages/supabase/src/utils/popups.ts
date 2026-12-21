import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'
import type {
  PopupCampaign,
  PopupCta,
  PopupFrequency,
  PopupPosition,
  PopupSurfaceTier,
  PopupTrigger,
  PopupType,
} from '../types/popups'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type DbTriggerType = Database['public']['Tables']['popup_campaigns']['Row']['trigger_type']
type DbSurfaceTier = Database['public']['Tables']['popup_campaigns']['Row']['surface_tier']

function toDbTriggerType(trigger?: PopupTrigger | string): DbTriggerType {
  switch (trigger) {
    case 'immediate':
      return 'immediate'
    case 'delay':
    case 'eligible_pdp_view':
      return 'delay'
    case 'scroll':
    case 'landing_scroll':
      return 'scroll'
    case 'exit_intent':
      return 'exit_intent'
    case 'cart_threshold_near':
      return 'cart_threshold'
    default:
      return 'delay'
  }
}

function toDbSurfaceTier(surfaceTier?: PopupSurfaceTier, position?: PopupPosition): DbSurfaceTier {
  if (
    surfaceTier === 'top_bar' ||
    surfaceTier === 'bottom_sheet' ||
    surfaceTier === 'floating_pill' ||
    surfaceTier === 'center_modal'
  ) {
    return surfaceTier
  }
  if (position === 'top_banner') return 'top_bar'
  if (position === 'center_modal') return 'center_modal'
  if (position === 'bottom_bar') return 'bottom_sheet'
  return 'floating_pill'
}

function positionFromSurfaceTier(surfaceTier?: DbSurfaceTier): PopupPosition {
  if (surfaceTier === 'top_bar') return 'top_banner'
  if (surfaceTier === 'center_modal') return 'center_modal'
  if (surfaceTier === 'bottom_sheet') return 'bottom_bar'
  return 'bottom_right'
}

function mapCampaignRow(row: any): PopupCampaign {
  const promo = row.promotions
  let contentObj: Record<string, any> = {}
  if (row.content && typeof row.content === 'object' && !Array.isArray(row.content)) {
    contentObj = row.content as Record<string, any>
  } else if (typeof row.content === 'string' && row.content.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(row.content)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        contentObj = parsed
      }
    } catch {
      contentObj = {}
    }
  }

  const isPromoActive = promo ? Boolean(promo.is_active) : true
  const liveStartAt = promo?.starts_at || contentObj.start_at || null
  const liveEndAt = promo?.ends_at || contentObj.end_at || null

  const storedPrimaryCta = (row.primary_cta || contentObj.primary_cta) as PopupCta | undefined
  let activeCouponCode = storedPrimaryCta?.coupon_code
  if (promo?.coupons && promo.coupons.length > 0) {
    const pubCoupon =
      promo.coupons.find((c: any) => c.is_active && c.is_public) ||
      promo.coupons.find((c: any) => c.is_active)
    if (pubCoupon?.code) {
      activeCouponCode = pubCoupon.code
    }
  }

  const primaryCta: PopupCta | undefined = storedPrimaryCta
    ? {
        ...storedPrimaryCta,
        coupon_code: activeCouponCode ?? storedPrimaryCta.coupon_code,
      }
    : activeCouponCode
      ? {
          text: 'Copy Code & Shop',
          action: 'copy_and_apply',
          coupon_code: activeCouponCode,
          link: '/shop',
          variant: 'primary',
        }
      : {
          text: 'Explore Offer',
          action: 'navigate',
          link: '/shop',
          variant: 'primary',
        }

  const rawBodyContent =
    typeof contentObj.body === 'string'
      ? contentObj.body
      : typeof row.content === 'string'
        ? row.content
        : ''

  return {
    id: row.id,
    promotion_id: row.promotion_id || null,
    title: row.title,
    headline: row.headline || contentObj.headline || row.title,
    subheadline: row.subheadline ?? contentObj.subheadline ?? '',
    content: rawBodyContent,
    badge_text: row.badge_text ?? contentObj.badge_text ?? '',
    type: ((row.type || contentObj.type) as PopupType) || 'sale',
    surface_tier: (row.surface_tier as PopupSurfaceTier) || 'bottom_sheet',
    is_active: Boolean(row.is_active) && isPromoActive,
    banner_image_url: row.banner_image_url ?? contentObj.banner_image_url ?? '',
    bg_color: contentObj.bg_color || '',
    text_color: contentObj.text_color || '',
    position:
      (row.position as PopupPosition) ||
      (contentObj.position as PopupPosition) ||
      positionFromSurfaceTier(row.surface_tier),
    trigger: (contentObj.trigger as PopupTrigger) || (row.trigger_type as PopupTrigger) || 'delay',
    trigger_delay_seconds: row.trigger_delay_seconds ?? 4,
    trigger_scroll_percentage: row.trigger_scroll_percentage ?? 40,
    target_pages:
      Array.isArray(row.target_pages) && row.target_pages.length > 0
        ? row.target_pages
        : Array.isArray(row.target_routes) && row.target_routes.length > 0
          ? row.target_routes
          : ['*'],
    frequency: ((row.frequency || contentObj.frequency) as PopupFrequency) || 'once_per_session',
    priority_rank: row.priority_rank ?? 10,
    cooldown_minutes:
      row.cooldown_minutes ??
      contentObj.cooldown_minutes ??
      (typeof row.cooldown_seconds === 'number' ? Math.round(row.cooldown_seconds / 60) : 2),
    start_at: row.start_at || liveStartAt,
    end_at: row.end_at || liveEndAt,
    primary_cta: primaryCta,
    secondary_cta: (row.secondary_cta || contentObj.secondary_cta) as PopupCta | undefined,
    impression_count: Number(row.impression_count ?? contentObj.impression_count) || 0,
    click_count: Number(row.click_count ?? contentObj.click_count) || 0,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || new Date().toISOString(),
  }
}

export const DEFAULT_POPUPS: PopupCampaign[] = []

/**
 * Checks if a pathname matches a set of target page patterns.
 * Supports '*' (all pages), glob suffixes ('/*', '*'), query parameters, and entity context.
 */
export function matchesPagePattern(
  pathname: string,
  targetPages?: string[],
  searchParams?: Record<string, string> | URLSearchParams,
  targetCategories?: string[],
  targetProducts?: string[],
  entityContext?: { categoryId?: string; productId?: string }
): boolean {
  if (!targetPages || targetPages.length === 0) return true
  const normPath = pathname.split('?')[0].replace(/\/+$/, '') || '/'

  // Entity context matches
  if (targetCategories && targetCategories.length > 0 && entityContext?.categoryId) {
    if (targetCategories.includes(entityContext.categoryId)) return true
  }
  if (targetProducts && targetProducts.length > 0 && entityContext?.productId) {
    if (targetProducts.includes(entityContext.productId)) return true
  }

  const searchParamsObj: Record<string, string> =
    searchParams instanceof URLSearchParams
      ? Object.fromEntries(Array.from(searchParams.entries()))
      : searchParams || {}

  return targetPages.some((pattern) => {
    const trimmed = pattern.trim()
    if (trimmed === '*' || trimmed === 'all') return true

    // Check if pattern contains query parameter requirements (e.g. /shop?category=hoodies)
    if (trimmed.includes('?')) {
      const [patPath, patQuery] = trimmed.split('?')
      const cleanPatPath = (patPath || '').replace(/\/+$/, '') || '/'
      if (normPath !== cleanPatPath && !(cleanPatPath.endsWith('*') && normPath.startsWith(cleanPatPath.slice(0, -1)))) {
        return false
      }
      const expectedParams = new URLSearchParams(patQuery)
      const expectedEntries = Array.from(expectedParams.entries())
      for (let i = 0; i < expectedEntries.length; i++) {
        const [key, val] = expectedEntries[i]!
        if (searchParamsObj[key] !== val) {
          return false
        }
      }
      return true
    }

    if (trimmed.endsWith('/*')) {
      const prefix = trimmed.slice(0, -2).replace(/\/+$/, '')
      return normPath === prefix || normPath.startsWith(prefix + '/')
    }
    if (trimmed.endsWith('*')) {
      const prefix = trimmed.slice(0, -1).replace(/\/+$/, '')
      return normPath === prefix || normPath.startsWith(prefix)
    }

    const cleanPattern = trimmed.replace(/\/+$/, '') || '/'
    return normPath === cleanPattern
  })
}

/**
 * Fetch all popups from `popup_campaigns` with live synchronization from master `promotions`.
 */
export async function getStorefrontPopups(
  supabase?: SupabaseClient<Database> | null,
  options?: {
    activeOnly?: boolean
    pathname?: string
    searchParams?: Record<string, string> | URLSearchParams
    categoryId?: string
    productId?: string
  }
): Promise<PopupCampaign[]> {
  if (!supabase) return []

  const { data: dbPopups, error: dbErr } = await supabase
    .from('popup_campaigns')
    .select(`
      *,
      promotions:promotions(
        id,
        is_active,
        starts_at,
        ends_at,
        coupons:promotion_coupons(code, is_public, is_active)
      )
    `)
    .order('priority_rank', { ascending: false })
    .order('created_at', { ascending: false })

  if (dbErr) {
    console.error('Failed to fetch popup_campaigns:', dbErr.message)
    return []
  }

  const popups = (dbPopups || []).map(mapCampaignRow)
  const now = new Date()

  return popups.filter((item) => {
    if (options?.activeOnly) {
      if (!item.is_active) return false
      if (item.start_at && new Date(item.start_at) > now) return false
      if (item.end_at && new Date(item.end_at) < now) return false
    }

    if (options?.pathname) {
      if (
        !matchesPagePattern(
          options.pathname,
          item.target_pages,
          options.searchParams,
          undefined,
          undefined,
          { categoryId: options.categoryId, productId: options.productId }
        )
      ) {
        return false
      }
    }

    return true
  })
}

/**
 * Fetch a single popup campaign by ID from `popup_campaigns`.
 */
export async function getStorefrontPopupById(
  supabase: SupabaseClient<Database> | null | undefined,
  id: string
): Promise<PopupCampaign | null> {
  if (!supabase || !UUID_REGEX.test(id)) return null

  const { data, error } = await supabase
    .from('popup_campaigns')
    .select(`
      *,
      promotions:promotions(
        id,
        is_active,
        starts_at,
        ends_at,
        coupons:promotion_coupons(code, is_public, is_active)
      )
    `)
    .eq('id', id)
    .maybeSingle()

  if (error || !data) return null
  return mapCampaignRow(data)
}

/**
 * Save or update a popup campaign directly in `popup_campaigns`.
 */
export async function saveStorefrontPopup(
  supabase: SupabaseClient<Database> | null | undefined,
  campaign: Partial<PopupCampaign> & { id?: string }
): Promise<{ success: boolean; popup?: PopupCampaign; error?: string }> {
  if (!supabase) {
    return { success: false, error: 'Database client is required to save popup campaigns' }
  }

  const now = new Date().toISOString()
  const isUpdate = Boolean(campaign.id && UUID_REGEX.test(campaign.id))

  let existingRow: any = null
  if (isUpdate && campaign.id) {
    const { data } = await supabase
      .from('popup_campaigns')
      .select('*')
      .eq('id', campaign.id)
      .maybeSingle()
    existingRow = data
  }

  let prevContent: Record<string, any> = {}
  if (
    existingRow?.content &&
    typeof existingRow.content === 'object' &&
    !Array.isArray(existingRow.content)
  ) {
    prevContent = existingRow.content as Record<string, any>
  } else if (typeof existingRow?.content === 'string') {
    if (existingRow.content.trim().startsWith('{')) {
      try {
        prevContent = JSON.parse(existingRow.content)
      } catch {
        prevContent = { body: existingRow.content }
      }
    } else {
      prevContent = { body: existingRow.content }
    }
  }

  const nextStartAt =
    campaign.start_at !== undefined ? campaign.start_at : (prevContent.start_at ?? null)
  const nextEndAt =
    campaign.end_at !== undefined ? campaign.end_at : (prevContent.end_at ?? null)
  const nextBody = campaign.content ?? prevContent.body ?? ''
  const nextHeadline =
    campaign.headline ?? existingRow?.headline ?? prevContent.headline ?? campaign.title ?? 'Exclusive Announcement'
  const nextSubheadline =
    campaign.subheadline ?? existingRow?.subheadline ?? prevContent.subheadline ?? ''
  const nextBadgeText =
    campaign.badge_text ?? existingRow?.badge_text ?? prevContent.badge_text ?? ''
  const nextType = campaign.type ?? existingRow?.type ?? prevContent.type ?? 'sale'
  const nextBannerUrl =
    campaign.banner_image_url ?? existingRow?.banner_image_url ?? prevContent.banner_image_url ?? ''
  const nextPosition =
    campaign.position ?? existingRow?.position ?? prevContent.position ?? 'bottom_right'
  const nextTrigger =
    campaign.trigger ?? prevContent.trigger ?? existingRow?.trigger_type ?? 'delay'
  const nextFrequency =
    campaign.frequency ?? existingRow?.frequency ?? prevContent.frequency ?? 'once_per_session'
  const nextCooldownMinutes =
    campaign.cooldown_minutes ?? existingRow?.cooldown_minutes ?? prevContent.cooldown_minutes ?? 2
  const nextTargetPages =
    campaign.target_pages && campaign.target_pages.length > 0
      ? campaign.target_pages
      : existingRow?.target_pages || existingRow?.target_routes || ['*']
  const nextPrimaryCta =
    campaign.primary_cta !== undefined
      ? campaign.primary_cta
      : existingRow?.primary_cta || prevContent.primary_cta || { text: 'Shop Now', action: 'navigate', link: '/shop' }
  const nextSecondaryCta =
    campaign.secondary_cta !== undefined
      ? campaign.secondary_cta
      : (existingRow?.secondary_cta ?? prevContent.secondary_cta ?? null)

  // Flat-column payload matching live public.popup_campaigns schema (start_at/end_at stored in content JSON text when set)
  const flatContentText =
    nextStartAt || nextEndAt
      ? JSON.stringify({
          body: nextBody,
          start_at: nextStartAt,
          end_at: nextEndAt,
          trigger: nextTrigger,
        })
      : nextBody

  const flatDbPayload = {
    promotion_id:
      campaign.promotion_id !== undefined
        ? campaign.promotion_id
        : (existingRow?.promotion_id ?? null),
    title: campaign.title || existingRow?.title || 'Untitled Campaign',
    headline: nextHeadline,
    subheadline: nextSubheadline,
    content: flatContentText,
    badge_text: nextBadgeText,
    type: nextType,
    surface_tier: toDbSurfaceTier(
      campaign.surface_tier || existingRow?.surface_tier,
      nextPosition
    ),
    is_active: campaign.is_active ?? existingRow?.is_active ?? true,
    banner_image_url: nextBannerUrl,
    position: nextPosition,
    trigger_type: toDbTriggerType(nextTrigger),
    trigger_delay_seconds:
      campaign.trigger_delay_seconds ?? existingRow?.trigger_delay_seconds ?? 3,
    trigger_scroll_percentage:
      campaign.trigger_scroll_percentage ?? existingRow?.trigger_scroll_percentage ?? 30,
    target_pages: nextTargetPages,
    frequency: nextFrequency,
    priority_rank: campaign.priority_rank ?? existingRow?.priority_rank ?? 10,
    cooldown_minutes: nextCooldownMinutes,
    primary_cta: nextPrimaryCta,
    secondary_cta: nextSecondaryCta,
    updated_at: now,
  }

  const mergedContent = {
    ...prevContent,
    headline: nextHeadline,
    subheadline: nextSubheadline,
    body: nextBody,
    badge_text: nextBadgeText,
    type: nextType,
    banner_image_url: nextBannerUrl,
    bg_color: campaign.bg_color ?? prevContent.bg_color ?? '',
    text_color: campaign.text_color ?? prevContent.text_color ?? '',
    position: nextPosition,
    trigger: nextTrigger,
    frequency: nextFrequency,
    cooldown_minutes: nextCooldownMinutes,
    start_at: nextStartAt,
    end_at: nextEndAt,
    primary_cta: nextPrimaryCta,
    secondary_cta: nextSecondaryCta,
    impression_count: Number(prevContent.impression_count) || 0,
    click_count: Number(prevContent.click_count) || 0,
  }

  const legacyDbPayload = {
    promotion_id: flatDbPayload.promotion_id,
    title: flatDbPayload.title,
    surface_tier: flatDbPayload.surface_tier,
    target_routes: nextTargetPages,
    trigger_type: flatDbPayload.trigger_type,
    trigger_delay_seconds: flatDbPayload.trigger_delay_seconds,
    trigger_scroll_percentage: flatDbPayload.trigger_scroll_percentage,
    priority_rank: flatDbPayload.priority_rank,
    is_active: flatDbPayload.is_active,
    content: mergedContent as any,
    updated_at: now,
  }

  const selectClause = `
    *,
    promotions:promotions(
      id,
      is_active,
      starts_at,
      ends_at,
      coupons:promotion_coupons(code, is_public, is_active)
    )
  `

  const executeWrite = async (payload: Record<string, any>) => {
    if (isUpdate && existingRow) {
      return supabase
        .from('popup_campaigns')
        .update(payload as any)
        .eq('id', existingRow.id)
        .select(selectClause)
        .single()
    }
    return supabase
      .from('popup_campaigns')
      .insert({ ...payload, created_at: now } as any)
      .select(selectClause)
      .single()
  }

  let { data, error } = await executeWrite(flatDbPayload)
  if (error && (error.code === 'PGRST204' || /schema cache/i.test(error.message || ''))) {
    const fallbackRes = await executeWrite(legacyDbPayload)
    data = fallbackRes.data
    error = fallbackRes.error
  }

  if (error || !data) {
    return {
      success: false,
      error: error?.message || `Failed to ${isUpdate ? 'update' : 'create'} popup campaign`,
    }
  }

  return { success: true, popup: mapCampaignRow(data) }
}

/**
 * Delete a popup campaign by ID from `popup_campaigns`.
 */
export async function deleteStorefrontPopup(
  supabase: SupabaseClient<Database> | null | undefined,
  id: string
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) {
    return { success: false, error: 'Database client is required to delete popup campaign' }
  }
  if (!UUID_REGEX.test(id)) {
    return { success: false, error: 'Invalid popup campaign ID' }
  }

  const { error } = await supabase.from('popup_campaigns').delete().eq('id', id)
  if (error) {
    return { success: false, error: error.message }
  }

  return { success: true }
}

/**
 * Track an impression or CTA click for a popup campaign in `popup_campaigns.content`.
 */
export async function recordPopupAnalytics(
  supabase: SupabaseClient<Database> | null | undefined,
  id: string,
  event: 'impression' | 'click'
): Promise<void> {
  if (!supabase || !UUID_REGEX.test(id)) return

  try {
    const { data: existing } = await supabase
      .from('popup_campaigns')
      .select('id, content')
      .eq('id', id)
      .maybeSingle()

    if (!existing) return

    const contentObj =
      existing.content && typeof existing.content === 'object' && !Array.isArray(existing.content)
        ? { ...(existing.content as Record<string, any>) }
        : {}

    if (event === 'impression') {
      contentObj.impression_count = (Number(contentObj.impression_count) || 0) + 1
    } else if (event === 'click') {
      contentObj.click_count = (Number(contentObj.click_count) || 0) + 1
    }

    await supabase
      .from('popup_campaigns')
      .update({
        content: contentObj as any,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
  } catch {
    // Non-blocking analytics failure
  }
}
