# ToolYard

**ToolYard** is a business-to-business online store for industrial tools and equipment. The storefront helps customers browse products, compare variants and prices, place orders, and request quotations. Administrators can manage the catalogue, orders, and customer enquiries.

## Features

- Product catalogue with categories, subcategories, brands, and variants
- Product search and browsing
- Product pricing, MRP, discounts, and GST information
- Customer registration and login
- Shopping cart and checkout with Cash on Delivery
- Order tracking and administration
- Admin workspace for catalogue and order management
- Product and quotation enquiries
- SQLite local database with optional Turso database support
- Optional Cloudinary image storage

## Tech stack

- **Backend:** Node.js and Express
- **Database:** SQLite via sql.js, with optional Turso (libSQL)
- **Frontend:** HTML, CSS, and JavaScript
- **Product images:** Local uploads and optional Cloudinary integration

## Getting started

### Requirements

- Node.js (LTS recommended)
- npm

### 1. Clone the repository

```bash
git clone https://github.com/pratapp7251-cpu/new.git
cd new
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a local `.env` file in the project root. Keep real credentials out of Git.

Example:

```env
PORT=3000
ADMIN_PIN=change-this-to-a-strong-private-pin

# Optional: use Turso instead of the local SQLite database
TURSO_DATABASE_URL=
TURSO_AUTH_TOKEN=

# Optional: Cloudinary image storage
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

Some optional integrations and enquiry-email settings may require additional environment variables. See [ENQUIRIES_SETUP.md](ENQUIRIES_SETUP.md) for email and quotation configuration.

### 4. Start the server

```bash
node server/app.js
```

Open the storefront at [http://localhost:3000](http://localhost:3000).

The admin workspace is available at [http://localhost:3000/admin](http://localhost:3000/admin).

## Database

By default, the application uses a local SQLite database stored under `data/`. To use Turso, set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in your local environment or deployment environment.

Do not commit database files, access tokens, API keys, or customer data.

## Deployment

Deploy the Node.js application on a hosting provider that supports a persistent Node.js process. Configure all required environment variables in the provider's secret/environment settings, then start the application with:

```bash
node server/app.js
```

Before making the site public:

- Set a strong, unique `ADMIN_PIN`.
- Configure production database credentials securely.
- Configure HTTPS and the production domain.
- Test customer registration, checkout, order management, and admin access.
- Rotate any credential that has ever been committed or shared publicly.

## Security

- Never commit `.env` files or real credentials.
- The repository's `.gitignore` excludes local environment files and database files.
- If a secret was pushed to GitHub, deleting the file from the latest commit does **not** erase it from Git history. Revoke or rotate the exposed credentials immediately. History cleanup may also be required.

## Project documentation

- [Enquiries and quotation setup](ENQUIRIES_SETUP.md)

## License

No license has been specified yet. All rights are reserved unless a license is added to this repository.
