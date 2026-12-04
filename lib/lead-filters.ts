import { WA_ACTIVE_STATUSES } from './whatsapp-constants';

/**
 * Single source of truth for the lead-pool filters, shared by GET /api/crm/leads
 * and the WhatsApp "enroll all matching filters" flow so the two never drift.
 */
export function buildLeadWhere(
  user: { id: number; role: string },
  searchParams: URLSearchParams
): { whereClause: string; params: any[] } {
  const status = searchParams.get('status');
  const callerId = searchParams.get('callerId');
  const search = searchParams.get('search') || '';
  const view = searchParams.get('view') || 'ACTIVE'; // ACTIVE | ARCHIVED | BLACKLIST | DIRECT_ONLY | TRASH | ALL

  const conditions: string[] = [];
  const params: any[] = [];

  // View-based filtering
  if (view === 'TRASH') {
    conditions.push('l.is_trashed = 1');
  } else {
    conditions.push('(l.is_trashed = 0 OR l.is_trashed IS NULL)');
    if (view === 'ARCHIVED') {
      conditions.push('l.is_archived = 1');
    } else if (view === 'BLACKLIST') {
      conditions.push('l.is_blacklisted = 1');
    } else if (view === 'DIRECT_ONLY') {
      conditions.push("l.source = 'DIRECT_REFERRAL' AND (l.is_archived = 0 OR l.is_archived IS NULL)");
    } else if (view !== 'ALL') {
      // Default: Only ACTIVE, non-archived, non-blacklisted leads
      conditions.push('(l.is_archived = 0 OR l.is_archived IS NULL) AND (l.is_blacklisted = 0 OR l.is_blacklisted IS NULL)');
    }
  }

  // Callers only ever see leads assigned to / created by them
  if (user.role === 'CALLER') {
    conditions.push('(l.assigned_to = ? OR l.created_by = ?)');
    params.push(user.id, user.id);
  } else if (callerId && callerId !== 'ALL') {
    if (callerId === 'UNASSIGNED') {
      conditions.push('(l.assigned_to IS NULL OR l.assigned_to = 0)');
    } else {
      conditions.push('l.assigned_to = ?');
      params.push(parseInt(callerId));
    }
  }

  if (status && status !== 'ALL') {
    conditions.push('l.status = ?');
    params.push(status);
  }

  const leadType = searchParams.get('leadType');
  if (leadType && leadType !== 'ALL') {
    if (leadType === 'BROKEN_WEBSITE') {
      conditions.push("(l.lead_type = 'BROKEN_WEBSITE' OR l.lead_type = 'EXPIRED_DOMAIN')");
    } else {
      conditions.push('l.lead_type = ?');
      params.push(leadType);
    }
  }

  if (search.trim()) {
    conditions.push('(l.name LIKE ? OR l.owner_name LIKE ? OR l.phone LIKE ? OR l.city LIKE ? OR l.category LIKE ?)');
    const q = `%${search.trim()}%`;
    params.push(q, q, q, q, q);
  }

  // WhatsApp drip filter
  const wa = searchParams.get('wa');
  if (wa && wa !== 'ALL') {
    switch (wa) {
      case 'NOT_ENROLLED':
        conditions.push('l.wa_status IS NULL');
        break;
      case 'ENROLLED':
        conditions.push(`l.wa_status IN (${WA_ACTIVE_STATUSES.map(() => '?').join(',')})`);
        params.push(...WA_ACTIVE_STATUSES);
        break;
      case 'REPLIED':
        conditions.push("l.wa_status = 'REPLIED'");
        break;
      case 'COMPLETED':
        conditions.push("l.wa_status = 'COMPLETED'");
        break;
      case 'OPTED_OUT':
        conditions.push('(l.wa_opted_out = 1 OR l.wa_status = \'OPTED_OUT\')');
        break;
      case 'FAILED':
        conditions.push("l.wa_status = 'FAILED'");
        break;
    }
  }

  return { whereClause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '', params };
}
