# Umami Analytics Setup Guide

## Overview

ourss uses [Umami](https://umami.is/) for privacy-focused, GDPR-compliant analytics. Umami is self-hosted alongside your ourss instance and does NOT:
- Use cookies
- Track individual users
- Share data with third parties
- Collect personal information

## What We Track

Umami tracks only **aggregate, anonymous** metrics:
- Page views (Dashboard, Articles, Digests, Discover, Settings)
- Feature usage events (when configured by the operator)
- Referrer sources
- Device types (desktop/mobile/tablet)
- Geographic location (country-level only)

**We do NOT track:**
- Individual user sessions
- Reading habits (what articles you read)
- Scroll depth or time-on-page
- Form inputs or search queries

## Prerequisites

- Docker and Docker Compose installed
- PostgreSQL database (required for Umami)
- Access to your server's environment variables

## Installation Steps

### 1. Create Umami Database

Umami needs its own PostgreSQL database separate from ourss.

```bash
# Connect to PostgreSQL
psql -U postgres

# Create Umami database
CREATE DATABASE umami;

# Grant permissions
GRANT ALL PRIVILEGES ON DATABASE umami TO ourss;

# Exit
\q
```

### 2. Configure Environment Variables

Edit your `.env` file and add:

```bash
# Analytics Configuration
UMAMI_APP_SECRET=<your-generated-secret>  # Generate with: openssl rand -base64 32
UMAMI_WEBSITE_ID=<will-be-set-after-setup>
UMAMI_API_URL=http://localhost:3001/api
```

### 3. Start Umami separately

Run Umami in its own Compose stack or host alongside ourss (ourss itself uses SQLite and does not bundle a PostgreSQL or Umami service). Point `UMAMI_API_URL`, `UMAMI_WEBSITE_ID`, and `UMAMI_SCRIPT_URL` in `.env` (or Admin → Integrations) at your running Umami instance.

### 4. Access Umami Dashboard

Open your browser and navigate to:
```
http://localhost:3001
```

Default login credentials:
- **Username**: `admin`
- **Password**: `umami`

**⚠️ IMPORTANT**: Change the admin password immediately after first login!

### 5. Create a Website

1. Log in to Umami dashboard
2. Click **Settings** → **Websites**
3. Click **Add Website**
4. Fill in:
   - **Name**: ourss Instance
   - **Domain**: yourinstance.com (or localhost for development)
   - **Enable Share URL**: No (keep analytics private)
5. Click **Save**
6. Copy the **Website ID** (a UUID)

### 6. Update Environment Variables

Update your `.env` file with the Website ID:

```bash
UMAMI_WEBSITE_ID=<paste-website-id-here>
```

### 7. Update Frontend Tracking Script

Edit `frontend/index.html` and replace the empty `data-website-id`:

```html
<script
  defer
  src="http://localhost:3001/script.js"
  data-website-id="<paste-website-id-here>"
  data-do-not-track="true"
></script>
```

For production, update the src URL:

```html
<script
  defer
  src="https://analytics.yourinstance.com/script.js"
  data-website-id="<your-website-id>"
  data-do-not-track="true"
></script>
```

### 8. Restart ourss

```bash
# If using PM2
pm2 restart ourss

# If using Docker
docker-compose restart app
```

### 9. Verify Installation

1. Visit your ourss instance
2. Navigate to a few pages
3. Check Umami dashboard (http://localhost:3001)
4. You should see page views appearing in real-time

## Production Deployment

### Reverse Proxy Configuration (Apache)

Add a subdomain for Umami analytics:

```apache
<VirtualHost *:80>
    ServerName analytics.yourinstance.com

    ProxyPreserveHost On
    ProxyPass / http://localhost:3001/
    ProxyPassReverse / http://localhost:3001/

    # Add SSL/HTTPS configuration here
</VirtualHost>
```

Then update:
1. Frontend tracking script src to use `https://analytics.yourinstance.com/script.js`
2. `UMAMI_API_URL` in `.env` to `https://analytics.yourinstance.com/api`

### Security Recommendations

1. **Restrict Umami access**: Only admins should access the dashboard
2. **Enable HTTPS**: Always use SSL for analytics domain
3. **Firewall rules**: Block direct access to port 3001, only allow through reverse proxy
4. **Regular updates**: Keep Umami container updated

```bash
# Update Umami
docker-compose pull umami
docker-compose up -d umami
```

## Using Umami Data

### Access Dashboard

Admins can view analytics at:
```
http://localhost:3001  (development)
https://analytics.yourinstance.com  (production)
```

### API Access (for Claude Code)

Umami provides a REST API for querying aggregate metrics. Create an API token:

1. Log in to Umami
2. Go to **Settings** → **Profile**
3. Click **Generate API Key**
4. Copy the API key

Then query metrics:

```bash
curl -H "Authorization: Bearer <api-key>" \
  http://localhost:3001/api/websites/<website-id>/stats
```

## Troubleshooting

### Umami container won't start

**Check database connection:**
```bash
docker-compose logs umami
```

Common issues:
- Database doesn't exist: Run `CREATE DATABASE umami;`
- Wrong credentials: Verify `DATABASE_URL` in docker-compose.yml
- Port conflict: Check if port 3001 is already in use

### No analytics data showing

1. Check browser console for errors
2. Verify tracking script loads: View source, look for Umami script
3. Check ad blockers: Some may block local analytics
4. Verify Website ID matches between `.env` and Umami dashboard

### Analytics blocked by ad blockers

Umami's tracking can be blocked by ad blockers. Solutions:

1. **Proxy the script**: Serve tracking script through your own domain
2. **Custom script name**: Rename `script.js` to something generic
3. **Accept it**: Privacy-conscious users have the right to opt out

## Data Retention

Umami stores data indefinitely by default. To set retention:

1. Access Umami database
2. Set retention period (e.g., 365 days for GDPR compliance)

```sql
-- Set 1-year retention
UPDATE website SET retention = 365 WHERE website_id = '<your-website-id>';
```

## Uninstalling Umami

If you want to remove analytics:

```bash
# Stop and remove Umami container
docker-compose stop umami
docker-compose rm umami

# Remove Umami database
psql -U postgres -c "DROP DATABASE umami;"

# Remove tracking script from frontend/index.html

# Remove environment variables from .env
```

## Privacy Compliance

Umami is designed to be GDPR, CCPA, and PECR compliant out of the box:
- ✅ No cookies or persistent identifiers
- ✅ No personal data collected
- ✅ IP addresses are anonymized
- ✅ Respects Do Not Track headers
- ✅ All data stored on your server

You do NOT need a cookie banner for Umami analytics.

## Support

- Umami Documentation: https://umami.is/docs
- ourss Issues: https://github.com/yourorg/ourss/issues
- Umami GitHub: https://github.com/umami-software/umami
