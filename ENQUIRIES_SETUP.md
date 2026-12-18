# ToolYard enquiry and quotation setup

## What customers can do
- Request a quotation from a product detail page, including when a variant is out of stock.
- Request a product that is not listed, with an optional reference URL from another website.
- Share their name, mobile number, email, quantity, location and message.

## What the admin can do
Open `/admin`, unlock the admin workspace, and use **Enquiries & Quotes** to search requests, open reference URLs, set a status (New, In Progress, Quoted, Closed), enter a quoted price and save internal notes.

Enquiries are stored in the SQLite/Turso database in the `enquiries` table. Customer enquiry submissions are saved even when email delivery is not configured.

## Environment variables
Set these variables in the server deployment environment (do not commit a real `.env` file or API key):

```env
ADMIN_PIN=replace-this-with-a-long-private-pin
ADMIN_EMAIL=your-business-email@example.com
EMAIL_FROM=ToolYard <verified-sender@your-domain.com>
RESEND_API_KEY=re_your_resend_api_key
```

Email notifications use Resend. Create an account, verify the sender domain/address, create an API key, and set the values above. `EMAIL_FROM` must be an approved sender for the Resend account. If the Resend variables are missing or email delivery fails, the enquiry remains saved in the admin panel; the customer still receives an on-screen enquiry reference.

The current fallback admin PIN remains `admin1234` if `ADMIN_PIN` is not configured. Change it before deploying publicly. Admin API access uses a server-issued HttpOnly session cookie after the PIN is validated.

## Local setup
After pulling the latest `main` branch, install dependencies if needed and restart the server. Open the storefront at `http://localhost:3000/` and admin at `http://localhost:3000/admin`.
