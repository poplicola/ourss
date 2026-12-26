# ourss API Documentation

Base URL: `/api`

All endpoints return JSON. Authentication is done via JWT tokens in the `Authorization` header.

## Authentication

### Register

Create a new user account.

```http
POST /api/auth/register
```

**Request Body:**
```json
{
  "username": "john",
  "email": "john@example.com",
  "password": "securepassword",
  "displayName": "John Doe" // optional
}
```

**Response:**
```json
{
  "user": {
    "id": "uuid",
    "username": "john",
    "email": "john@example.com",
    "displayName": "John Doe",
    "createdAt": "2024-01-01T00:00:00.000Z"
  },
  "token": "eyJhbGc..."
}
```

### Login

Authenticate with username/email and password.

```http
POST /api/auth/login
```

**Request Body:**
```json
{
  "usernameOrEmail": "john",
  "password": "securepassword"
}
```

**Response:**
```json
{
  "user": {
    "id": "uuid",
    "username": "john",
    "email": "john@example.com",
    "displayName": "John Doe",
    "avatar": null,
    "bio": null
  },
  "token": "eyJhbGc..."
}
```

### Get Current User

Get authenticated user's information.

```http
GET /api/auth/me
Authorization: Bearer {token}
```

**Response:**
```json
{
  "id": "uuid",
  "username": "john",
  "email": "john@example.com",
  "displayName": "John Doe",
  "bio": null,
  "avatar": null,
  "createdAt": "2024-01-01T00:00:00.000Z",
  "updatedAt": "2024-01-01T00:00:00.000Z",
  "_count": {
    "subscriptions": 5,
    "followers": 3,
    "following": 7
  }
}
```

### Update Profile

Update user profile information.

```http
PATCH /api/auth/profile
Authorization: Bearer {token}
```

**Request Body:**
```json
{
  "displayName": "John Doe",
  "bio": "RSS enthusiast",
  "avatar": "https://example.com/avatar.jpg"
}
```

## Feeds

All feed endpoints require authentication.

### Get Subscriptions

Get all feeds the user is subscribed to.

```http
GET /api/feeds
Authorization: Bearer {token}
```

**Response:**
```json
[
  {
    "id": "subscription-uuid",
    "userId": "user-uuid",
    "feedId": "feed-uuid",
    "title": "Custom Feed Name", // null if using default
    "folderId": null,
    "createdAt": "2024-01-01T00:00:00.000Z",
    "feed": {
      "id": "feed-uuid",
      "url": "https://example.com/feed.xml",
      "title": "Example Feed",
      "description": "An example RSS feed",
      "siteUrl": "https://example.com",
      "imageUrl": "https://example.com/logo.png",
      "lastFetchedAt": "2024-01-01T00:00:00.000Z",
      "lastSuccessAt": "2024-01-01T00:00:00.000Z"
    }
  }
]
```

### Subscribe to Feed

Subscribe to a new feed.

```http
POST /api/feeds/subscribe
Authorization: Bearer {token}
```

**Request Body:**
```json
{
  "url": "https://example.com/feed.xml",
  "customTitle": "My Feed", // optional
  "folderId": "folder-uuid" // optional
}
```

**Response:** Subscription object with feed details

### Unsubscribe from Feed

```http
DELETE /api/feeds/{subscriptionId}
Authorization: Bearer {token}
```

### Update Subscription

```http
PATCH /api/feeds/{subscriptionId}
Authorization: Bearer {token}
```

**Request Body:**
```json
{
  "title": "New Custom Title",
  "folderId": "folder-uuid" // or null
}
```

### Refresh Feed

Manually refresh a specific feed.

```http
POST /api/feeds/{feedId}/refresh
Authorization: Bearer {token}
```

**Response:**
```json
{
  "success": true,
  "articlesAdded": 5
}
```

## Articles

### Get Articles

Get articles from subscribed feeds.

```http
GET /api/articles?limit=50&offset=0&unread=true&feedId=uuid
Authorization: Bearer {token}
```

**Query Parameters:**
- `limit` (number, default: 50, max: 100) - Number of articles to return
- `offset` (number, default: 0) - Pagination offset
- `unread` (boolean) - Filter by read status
- `liked` (boolean) - Only articles you liked
- `feedId` (string) - Filter by specific feed
- `search` (string) - Search in title and content

**Response:**
```json
{
  "articles": [
    {
      "id": "uuid",
      "title": "Article Title",
      "excerpt": "Brief summary...",
      "content": "<p>Full content...</p>",
      "url": "https://example.com/article",
      "imageUrl": "https://example.com/image.jpg",
      "publishedAt": "2024-01-01T00:00:00.000Z",
      "isRead": false,
      "isLiked": false,
      "feed": {
        "id": "uuid",
        "title": "Feed Name",
        "siteUrl": "https://example.com"
      },
      "_count": {
        "comments": 3,
        "shares": 1
      }
    }
  ],
  "total": 100,
  "limit": 50,
  "offset": 0
}
```

### Get Single Article

Get detailed article with comments and shares.

```http
GET /api/articles/{id}
Authorization: Bearer {token}
```

### Mark as Read/Unread

```http
POST /api/articles/{id}/read
Authorization: Bearer {token}
```

```http
DELETE /api/articles/{id}/read
Authorization: Bearer {token}
```

## Comments

### Get Comments for Article

```http
GET /api/comments/article/{articleId}
Authorization: Bearer {token}
```

**Response:**
```json
[
  {
    "id": "uuid",
    "content": "Great article!",
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:00:00.000Z",
    "user": {
      "id": "uuid",
      "username": "john",
      "displayName": "John Doe",
      "avatar": null
    }
  }
]
```

### Create Comment

```http
POST /api/comments
Authorization: Bearer {token}
```

**Request Body:**
```json
{
  "articleId": "uuid",
  "content": "Great article!"
}
```

### Update Comment

```http
PATCH /api/comments/{id}
Authorization: Bearer {token}
```

**Request Body:**
```json
{
  "content": "Updated comment text"
}
```

### Delete Comment

```http
DELETE /api/comments/{id}
Authorization: Bearer {token}
```

## Social

### Share Article

```http
POST /api/social/share
Authorization: Bearer {token}
```

**Request Body:**
```json
{
  "articleId": "uuid",
  "note": "Check this out!", // optional
  "isPublic": false // default: false
}
```

### Get Shared Articles

Get articles shared by people you follow.

```http
GET /api/social/shares?limit=50&offset=0
Authorization: Bearer {token}
```

### Delete Share

```http
DELETE /api/social/share/{id}
Authorization: Bearer {token}
```

### Follow User

```http
POST /api/social/follow/{userId}
Authorization: Bearer {token}
```

### Unfollow User

```http
DELETE /api/social/follow/{userId}
Authorization: Bearer {token}
```

### Get Following

Get list of users you follow.

```http
GET /api/social/following
Authorization: Bearer {token}
```

### Get Followers

Get list of your followers.

```http
GET /api/social/followers
Authorization: Bearer {token}
```

### Search Users

```http
GET /api/social/users/search?q=john&limit=20
Authorization: Bearer {token}
```

## Instance

### Get Instance Info

Get public instance information (no authentication required).

```http
GET /api/instance
```

**Response:**
```json
{
  "name": "My ourss Instance",
  "description": "A self-hosted RSS reader",
  "allowRegistration": true,
  "version": "0.1.0",
  "userCount": 42
}
```

## Error Responses

All endpoints may return error responses in this format:

```json
{
  "error": "Error message",
  "details": [] // Optional validation errors
}
```

Common HTTP status codes:
- `400` - Bad Request (validation error)
- `401` - Unauthorized (missing or invalid token)
- `403` - Forbidden (insufficient permissions)
- `404` - Not Found
- `409` - Conflict (duplicate resource)
- `500` - Internal Server Error

## Rate Limiting

The API implements rate limiting:
- 100 requests per 15 minutes per IP address
- Rate limit headers are included in responses

## WebSocket Events

ourss uses Socket.io for real-time updates.

### Connect

```javascript
const socket = io('http://localhost:3000');
```

### Join Article Room

```javascript
socket.emit('join-article', articleId);
```

### Leave Article Room

```javascript
socket.emit('leave-article', articleId);
```

Real-time events (future implementation):
- `new-comment` - New comment on article
- `article-shared` - Article shared by followed user
