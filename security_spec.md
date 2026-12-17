# Security Specification (Phase 0 TDD) — Painel Gerencial UPA 24h Jetel Mendes

## 1. Data Invariants
- Public dashboard collections (`configuracoes`, `sazonalidades`, `indicadores_meta`, `producao_especialidades`, `producao_medica`, `ouvidoria`, `alertas_encaminhamentos`) are publicly readable only when `resource.data.publico == true` (or by a verified admin) for accountability meetings.
- All mutations (`create`, `update`, `delete`) across every collection strictly require a verified admin (`request.auth != null && request.auth.token.email_verified == true` and bootstrapped admin email `jeanp.oliver@gmail.com` or verified `/admins/{uid}` document).
- Every document ID must satisfy `^[a-zA-Z0-9_-]+$` (`<= 128` chars) to block path poisoning.
- Every record enforces strict field allowlisting (`keys().hasAll(...)` + `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update), strict string `.size()` limits, numeric non-negativity (`>= 0`), regex date formats (`YYYY-MM-DD`), immutable `createdBy`/`createdAt`, and server-enforced `request.time` timestamps.
- `/admins/{adminId}` contains admin PII (`email`) and is strictly isolated (`allow get` only by the owner `request.auth.uid == adminId` or existing admin; never publicly listable; never client-writable by self-escalation).

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated Write:** Anonymous visitor attempts `create` on `/indicadores_meta/ind_evil` -> DENIED (`isAdmin()` false).
2. **Non-Admin Authenticated Write:** Non-admin signed-in user attempts `update` on `/configuracoes/painel` -> DENIED (`isAdmin()` false).
3. **Unverified Email Admin Spoof:** Token claims `email: "jeanp.oliver@gmail.com"` with `email_verified: false` -> DENIED.
4. **Shadow Ghost Field on Create:** Admin sends `indicadores_meta` create payload containing extra undocumented key `isVerified: true` -> DENIED (`keys().hasOnly(...)`).
5. **Identity Spoofing on Create:** Admin sends `createdBy: "someone_else"` instead of `request.auth.uid` -> DENIED.
6. **Client Timestamp Tampering:** Admin sends `createdAt` or `updatedAt` != `request.time` -> DENIED.
7. **ID Poisoning:** Admin sends document ID containing spaces, slashes, or 200+ characters -> DENIED (`isValidId()`).
8. **Negative Primary Count:** Admin sends `valor_realizado: -10` or `muito_satisfatorio: -1` -> DENIED.
9. **Invalid Date Format:** Admin sends `data_referencia: "31/10/2026"` instead of `YYYY-MM-DD` -> DENIED.
10. **Oversized String Exhaustion:** Admin sends `titulo` or `observacao` exceeding maxLength (`> 220` / `> 1000` chars) -> DENIED.
11. **Unbounded Array / Invalid Element in Ouvidoria:** Admin sends `criticas_recorrentes` with 31 items or non-string element `[123]` -> DENIED.
12. **Self-Privilege Escalation / PII Scrape:** Non-admin attempts `create`/`update` or `list` on `/admins` -> DENIED.
