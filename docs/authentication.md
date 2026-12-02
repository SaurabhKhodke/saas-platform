# OpsPulse — Authentication Architecture

## Mechanism

OpsPulse uses **short-lived JWT access tokens** paired with **opaque rotating refresh tokens** stored in `HttpOnly` cookies.

```mermaid
sequenceDiagram
    autonumber
    participant UI as React App (Memory Token)
    participant API as Express API
    participant DB as PostgreSQL (users, refresh_tokens)

    UI->>API: POST /api/v1/auth/login (email, password)
    API->>DB: Load user + platformRole / active memberships
    API->>API: Verify Argon2id passwordHash
    API->>DB: Store SHA-256(refreshToken) + familyId
    API-->>UI: 200 OK { accessToken, user } + Set-Cookie(HttpOnly refresh token)

    UI->>API: GET /api/v1/customers (Authorization: Bearer accessToken)
    API->>API: Verify JWT signature & claims
    API->>DB: Resolve live user, membership, and permissions
    API-->>UI: 200 OK

    UI->>API: POST /api/v1/auth/refresh (Cookie: opspulse_refresh_token)
    API->>DB: Lookup SHA-256(token)
    alt Token already revoked (Reuse Detected)
        API->>DB: Revoke entire familyId
        API-->>UI: 401 REFRESH_TOKEN_REUSED
    else Valid unused token
        API->>DB: Mark old token revoked, store new rotated token hash
        API-->>UI: 200 OK { accessToken } + rotated Set-Cookie
    end
```

## Security Controls Implemented

- **Argon2id:** Passwords are hashed using Argon2id (`memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`). Plaintext passwords are never stored or returned.
- **No `localStorage` Refresh Tokens:** Refresh tokens are sent solely in `HttpOnly`, `SameSite=Lax` cookies scoped to `path: /api/v1/auth`. Access tokens live in React memory only and are restored on page reload via `/api/v1/auth/refresh`.
- **Token Reuse Detection:** Refresh tokens share a `familyId`. Presenting a previously rotated/revoked refresh token immediately revokes every active token in that family.
- **Login Rate Limiting:** `express-rate-limit` throttles repeated attempts against `/api/v1/auth/login`.
- **Live Status Enforcement:** `requireAuth` checks `user.status === 'ACTIVE'`, `membership.status === 'ACTIVE'`, and `tenant.status === 'ACTIVE'` from PostgreSQL on every request.
