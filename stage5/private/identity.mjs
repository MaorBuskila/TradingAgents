export const subject = s => typeof s === 'string' && s.length > 0 && s.trim()===s

// Use v21's authenticated server context, never user-submitted identity fields.
// Check the existing binding on every request, without claiming an unbound draft.
export function siteIdentity(getChatGPTUser, db) {
  return async () => {
    const user = await getChatGPTUser()
    if (!subject(user?.userId) || !subject(user?.email)) return null
    const row = await db.prepare("SELECT user_id FROM portfolio_draft WHERE id='primary' AND user_id=?")
      .bind(user.userId).first()
    return row?.user_id === user.userId ? user.userId : null
  }
}
