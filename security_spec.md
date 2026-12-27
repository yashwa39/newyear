# Wishfield Security Specification

## 1. Data Invariants

1. **Append-only public meadow**: Visitors may read (`get`, `list`) wishes and create new wish documents under `/wishes/{wishId}`. No client may `update` or `delete` existing wishes.
2. **Closed key schema**: Incoming `create` documents must contain exactly the required keys (`flowerType`, `wishText`, `authorName`, `x`, `z`, `visitorId`, `createdAt`) and no shadow/extra fields.
3. **Bounded strings & enum integrity**:
   - `flowerType` must be one of: `moon_lily`, `ember_rose`, `sunbloom`, `sakura_sprite`, `starbell`.
   - `wishText` must be a non-empty string with length `1..150`.
   - `authorName` must be a string with length `0..32`.
   - `visitorId` must be a string matching `^[a-zA-Z0-9_-]+$` with length `8..64`.
4. **Coordinate bounds**: `x` and `z` must be finite numbers within `[-20, 20]`.
5. **Temporal integrity**: `createdAt` must equal `request.time` (server timestamp).
6. **Path ID hardening**: `wishId` must match `^[a-zA-Z0-9_-]+$` and be at most 128 characters on `get` and `create`.
7. **Default deny**: Every collection path outside `/wishes/{wishId}` denies all reads and writes.

## 2. The "Dirty Dozen" Payloads (All Must Be Denied)

1. **Shadow field injection**: Valid wish plus `"isAdmin": true`.
2. **Missing required field**: Omit `wishText` or `createdAt`.
3. **Invalid flower enum**: `"flowerType": "void_orchid"`.
4. **Oversized wish text**: 151+ character `wishText`.
5. **Empty wish text**: `"wishText": ""`.
6. **Oversized author name**: 33+ character `authorName`.
7. **Forged client timestamp**: `createdAt` set to a past or future client timestamp instead of `request.time`.
8. **Out-of-bounds coordinates**: `"x": 999` or `"z": -500`.
9. **Wrong coordinate type**: `"x": "12"` (string instead of number).
10. **Invalid visitorId characters**: `"visitorId": "bad id!<script>"`.
11. **ID poisoning**: Document ID longer than 128 characters or containing special characters.
12. **Mutation / Deletion attempt**: Any `update` or `delete` on `/wishes/{wishId}`, or any write to `/other/{docId}`.
