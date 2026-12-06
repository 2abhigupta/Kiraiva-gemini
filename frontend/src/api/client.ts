import type {
  Bill, BillDraftLine, BillSummary, Metrics, Language,
  CommitInput, Dashboard, EditInput, Extraction, Mode, Note, NoteInput, PromiseGroup,
  PromiseRecord, Reason, RestockEvidence, RestockItem, SavedNote, ShelfItem, Timeframe,
} from '../types'

let tokenSource: () => Promise<string | undefined> = async () => undefined

export function setTokenSource(source: typeof tokenSource) { tokenSource = source }

export async function authenticatedFetch(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers)
  const token = await tokenSource()
  if (token) headers.set('Authorization', 'Bearer ' + token)
  return fetch('/api/v1' + path, { ...options, headers, cache: 'no-store' })
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await authenticatedFetch(path, options)
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    const detail = typeof data?.detail === 'string' ? data.detail : ''
    throw new Error(detail || 'HTTP ' + response.status)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

function mutate<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: object) {
  return request<T>(path, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
}

type PromiseChanges = Partial<Pick<PromiseRecord, 'status' | 'due_date' | 'reminder_time' | 'quantity' | 'unit'>>
type RestockChanges = Partial<Pick<RestockItem, 'order_quantity' | 'order_unit' | 'selected'>>

export const api = {
  config: () => request<{ auth_required: boolean; firebase_api_key: string; demo_enabled: boolean }>('/config'),
  store: () => request<{ demo: boolean; name: string }>('/store'),
  extractBill: ({ transcript, language }: NoteInput) =>
    mutate<{ lines: BillDraftLine[]; extraction_mode: Mode }>('POST', '/bills/extract', { transcript, language }),
  saveBill: (request_id: string, lines: BillDraftLine[], options: {
    status: 'draft' | 'finalized'; payment_status: Bill['payment_status'];
    discount_paise: number; tax_basis_points: number; round_rupee: boolean;
  }) => mutate<Bill>('POST', '/bills', { request_id, lines, ...options }),
  refund: (id: number, amount_paise: number, reason: string, request_id: string) =>
    mutate('POST', '/bills/' + id + '/refunds', { amount_paise, reason, request_id }),
  cancelBill: (id: number) => mutate<Bill>('POST', '/bills/' + id + '/cancel'),
  sandbox: (bill_id: number, amount_paise: number) =>
    mutate('POST', '/payments/sandbox/sync', { bill_id, amount_paise, reference: 'demo-invoice-' + bill_id }),
  analytics: (period: string, signal?: AbortSignal) => request<Metrics>('/analytics?period=' + period, { signal }),
  ask: (text: string, language: Language) => mutate<{
    mode: Mode; source: string; as_of: string; summary?: Metrics; today?: Metrics;
    yesterday?: Metrics; promises?: PromiseRecord[]; items?: RestockItem[],
  }>('POST', '/analytics/ask', { text, language }),
  draftMessage: (text: string, language: Language) =>
    mutate<{ draft: string; mode: Mode }>('POST', '/messages/draft', { text, language }),
  recordExpense: (label: string, amount_paise: number) => mutate('POST', '/expenses', { label, amount_paise }),
  payments: (signal?: AbortSignal) => request<{
    id: number; provider: string; bill_id: number; amount_paise: number; reconciliation?: string,
  }[]>('/payments', { signal }),
  activity: (signal?: AbortSignal) => request<{
    id: number; kind: string; reference: string; created_at: string,
  }[]>('/activity', { signal }),
  settings: (signal?: AbortSignal) => request<{ name: string; demo: boolean }>('/settings', { signal }),
  updateSettings: (name: string) => mutate('PATCH', '/settings', { name }),
  bills: (signal?: AbortSignal) => request<BillSummary[]>('/bills', { signal }),
  bill: (id: number, signal?: AbortSignal) => request<Bill>('/bills/' + id, { signal }),
  health: (signal?: AbortSignal) => request<{ status: 'ok'; extraction_mode: Mode }>('/health', { signal }),
  dashboard: (signal?: AbortSignal) => request<Dashboard>('/dashboard', { signal }),
  extract: (note: NoteInput) => mutate<Extraction>('POST', '/notes/extract', note),
  transcribe: (payload: { audio_base64: string; mime_type: string; language: string }) =>
    mutate<{ transcript: string; mode: Mode }>('POST', '/notes/transcribe', payload),
  commit: (note: CommitInput) => mutate<SavedNote>('POST', '/notes/commit', note),
  notes: (signal?: AbortSignal) => request<Note[]>('/notes', { signal }),
  updateNote: (id: number, note: EditInput) => mutate<SavedNote>('PATCH', '/notes/' + id, note),
  deleteNote: (id: number) => mutate<void>('DELETE', '/notes/' + id),
  shadowShelf: (filters: { search: string; reason: Reason | ''; timeframe: Timeframe }, signal?: AbortSignal) => {
    const query = new URLSearchParams({ search: filters.search, timeframe: filters.timeframe })
    if (filters.reason) query.set('reason', filters.reason)
    return request<ShelfItem[]>('/shadow-shelf?' + query.toString(), { signal })
  },
  toggleRestock: (id: number) => mutate<ShelfItem>('POST', '/shadow-shelf/' + id + '/restock-toggle'),
  markRestocked: (id: number) => mutate<ShelfItem>('POST', '/shadow-shelf/' + id + '/mark-restocked'),
  promises: (group?: PromiseGroup, signal?: AbortSignal) =>
    request<PromiseRecord[]>('/promises' + (group ? '?group=' + group : ''), { signal }),
  updatePromise: (id: number, patch: PromiseChanges) => mutate<PromiseRecord>('PATCH', '/promises/' + id, patch),
  restockIdeas: (signal?: AbortSignal) => request<(ShelfItem & { evidence: RestockEvidence })[]>('/restock/suggestions', { signal }),
  recordInventory: (product: string, unit: string, on_hand: number) =>
    mutate('POST', '/inventory', { product, unit, on_hand }),
  restock: (signal?: AbortSignal) => request<RestockItem[]>('/restock', { signal }),
  updateRestock: (id: number, patch: RestockChanges) => mutate<RestockItem>('PATCH', '/restock/' + id, patch),
  confirmOrder: (itemIds: number[]) =>
    mutate<{ confirmed_count: number; items: RestockItem[] }>('POST', '/restock/confirm-sent', { item_ids: itemIds }),
  resetDemo: () => mutate<{ status: 'ok' }>('POST', '/demo/reset'),
}
