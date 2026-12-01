// What each emailed code is hashed under (SCRUM-330). Every code shares the login code secret, so
// the subject is what keeps one purpose apart from another (OWASP A04:2025): a sign-in code is
// hashed under the bare address, and the others under a purpose name with a colon after it.

/** A Super Admin's 15-minute confirmation (PBI-23): no address is ever this subject. */
export function confirmSubject(userId: string): string {
  return `confirm:${userId}`;
}
