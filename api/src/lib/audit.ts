export interface AuditLogInput {
  userId: string | null;
  action: string;
  entity: string;
  entityId: string;
  detail?: Record<string, unknown>;
  ipAddress?: string;
}

export async function writeAuditLog(db: D1Database, input: AuditLogInput): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_log (id, user_id, action, entity, entity_id, detail, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      input.userId,
      input.action,
      input.entity,
      input.entityId,
      JSON.stringify(input.detail ?? {}),
      input.ipAddress ?? ''
    )
    .run();
}
