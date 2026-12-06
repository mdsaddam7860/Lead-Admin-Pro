import { NextRequest, NextResponse } from 'next/server';
import { getPool, initDatabase } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { buildLeadWhere } from '@/lib/lead-filters';

export const dynamic = 'force-dynamic';


export async function GET(req: NextRequest) {
  try {
    await initDatabase();
    const user = getSessionUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
    const limit = Math.min(100, Math.max(10, parseInt(searchParams.get('limit') || '25')));
    const offset = (page - 1) * limit;

    const db = getPool();
    // Filters (view, caller, status, defect, search, WhatsApp) are shared with the WhatsApp enrollment flow
    const { whereClause, params } = buildLeadWhere(user, searchParams);

    // Run count query and data select query concurrently with Promise.all
    const [
      [countRows],
      [leads],
    ]: any = await Promise.all([
      db.execute(`SELECT COUNT(*) as total FROM leads l ${whereClause}`, params),
      db.execute(
        `SELECT 
          l.id, l.place_id, l.name, l.phone, l.address, l.city, l.sub_area, 
          l.category, l.rating, l.review_count, l.website_url, l.maps_url, 
          l.lead_type, l.audit_score, l.audit_issues, l.assigned_to, l.status,
          l.owner_name, l.lead_score, l.source, l.created_by, l.created_by_name,
          l.deal_value, l.is_blacklisted, l.blacklist_reason, l.is_archived,
          l.created_at, l.updated_at,
          l.wa_status, l.wa_current_step, l.wa_service_type, l.wa_last_sent_at, l.wa_opted_out, l.wa_last_error,
l.wa_needs_human_reply, l.wa_last_inbound_at, l.wa_last_inbound_preview,
          u.name as assigned_caller_name,
          (SELECT COUNT(*) FROM call_logs cl WHERE cl.lead_id = l.id) as total_calls,
          (SELECT cl.created_at FROM call_logs cl WHERE cl.lead_id = l.id ORDER BY cl.id DESC LIMIT 1) as last_called_at,
          (SELECT cl.notes FROM call_logs cl WHERE cl.lead_id = l.id ORDER BY cl.id DESC LIMIT 1) as last_call_notes,
          (SELECT cl.follow_up_date FROM call_logs cl WHERE cl.lead_id = l.id ORDER BY cl.id DESC LIMIT 1) as next_follow_up
        FROM leads l
        LEFT JOIN users u ON l.assigned_to = u.id
        ${whereClause}
        ORDER BY 
          CASE 
            WHEN l.source = 'DIRECT_REFERRAL' THEN 0
            WHEN l.status = 'INTERESTED' THEN 1
            WHEN l.status = 'CALLBACK' THEN 2
            WHEN l.status = 'NEW' THEN 3
            WHEN l.status = 'CALLED' THEN 4
            WHEN l.status = 'CONVERTED' THEN 5
            ELSE 6
          END,
          l.updated_at DESC
        LIMIT ? OFFSET ?`,
        [...params, limit.toString(), offset.toString()]
      ),
    ]);

    const totalCount = countRows[0].total;

    return NextResponse.json({
      success: true,
      leads,
      pagination: {
        page,
        limit,
        total: totalCount,
        totalPages: Math.ceil(totalCount / limit),
      },
    });
  } catch (err: any) {
    console.error('[API /api/crm/leads] Error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Error fetching CRM leads' },
      { status: 500 }
    );
  }
}

// POST: Add Direct Client / Employee Referral
export async function POST(req: NextRequest) {
  try {
    await initDatabase();
    const user = getSessionUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const {
      name,
      ownerName,
      phone,
      city = 'Patna',
      subArea = '',
      category = 'Business Service',
      websiteUrl = null,
      dealValue = 0,
      status = 'INTERESTED',
      notes = '',
    } = body;

    if (!name || !phone) {
      return NextResponse.json(
        { success: false, error: 'Business name and phone number are required.' },
        { status: 400 }
      );
    }

    const db = getPool();
    const cleanPhone = phone.trim();
    const uniquePlaceId = `direct_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    const parsedDealValue = parseFloat(dealValue) || 0;

    // Check if phone already exists
    const [existing]: any = await db.execute('SELECT id, name FROM leads WHERE phone = ? LIMIT 1', [cleanPhone]);
    if (existing && existing.length > 0) {
      return NextResponse.json(
        { success: false, error: `This phone number is already registered under lead "${existing[0].name}".` },
        { status: 409 }
      );
    }

    // Insert direct client
    const [result]: any = await db.execute(
      `INSERT INTO leads (
        place_id, name, owner_name, phone, address, city, sub_area, category,
        rating, review_count, website_url, lead_type, lead_score, source,
        created_by, created_by_name, assigned_to, status, deal_value
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5.0, 1, ?, ?, 'HOT', 'DIRECT_REFERRAL', ?, ?, ?, ?, ?)`,
      [
        uniquePlaceId,
        name.trim(),
        ownerName?.trim() || 'Owner',
        cleanPhone,
        `${subArea ? subArea + ', ' : ''}${city}`,
        city,
        subArea || city,
        category,
        websiteUrl?.trim() || null,
        websiteUrl ? 'HEALTHY' : 'NO_WEBSITE',
        user.id,
        user.name,
        user.id, // Auto-assign to the employee who brought it
        status,
        parsedDealValue,
      ]
    );

    const newLeadId = result.insertId;

    // Log the creation note if notes provided
    if (notes.trim()) {
      await db.execute(
        `INSERT INTO call_logs (lead_id, caller_id, status, notes) VALUES (?, ?, ?, ?)`,
        [newLeadId, user.id, status, `[Direct Client Added by ${user.name}]: ${notes.trim()}`]
      );
    }

    return NextResponse.json({
      success: true,
      message: `Direct client "${name}" successfully added and credited to ${user.name}!`,
      leadId: newLeadId,
    });
  } catch (err: any) {
    console.error('[API POST /api/crm/leads] Error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Error creating direct client lead' },
      { status: 500 }
    );
  }
}