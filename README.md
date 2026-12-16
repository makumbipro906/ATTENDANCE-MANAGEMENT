## THIS IS MY NEW WALK THROUGH, I BASICALLY JUST TESTED AND FOUND A WAY TO HOST A SAMPLE ON SUPABASE AND HERE A RE THE STEPS

## Make sure you are the directory and installl the dependencies
cd my-app
npm install


## 2. Configure Environment Variables
Copy my-app/.env.example to my-app/.env.local (never commit .env.local to Git) and configure:

DATABASE_URL: Your Supabase transaction pooler URI (port 6543) with ?pgbouncer=true&sslmode=verify-full.
DIRECT_URL: Your direct PostgreSQL URI with ?sslmode=verify-full and the bundled Supabase CA path.

Note: If your database password contains special characters (@, #, $, %, &, etc.), URL-encode them (e.g., # → %23, @ → %40).

DATABASE_POOL_MAX: Set to 5 for local development (use 1 on serverless deployments like Vercel).

OTP_DELIVERY_MODE: Set to development to display the 6-digit OTP in the browser/API response on localhost without needing an SMS provider.

## 3. Run the Development Server
npm run dev

Open http://localhost:3000 in your browser. On the first request, the app will automatically connect to PostgreSQL and run schema migrations.

(Tip: If you see hydration warnings from browser extensions like ad/tracker blockers, test in an Incognito window.)

## 4. Initialize the First Super-Administrator(very important)...***
On a fresh database, create the first admin account (password must be at least 12 characters):

curl -X POST http://localhost:3000/api/auth/setup \
  -H "Content-Type: application/json" \
  -d '{
    "username": "YOUR_ADMIN_USERNAME",
    "password": "YOUR_12_CHAR_PASSWORD"
  }'

With OTP_DELIVERY_MODE=development enabled, the JSON response will return a developmentOtp code. Use that 6-digit code in the password field on http://localhost:3000/login to complete your first sign-in.

5. Baseline School Configuration
Once signed in, navigate to School Settings (/settings) and add at least one:

Academic Year

Term

Class

Stream

Section

This unlocks student enrollment and the rest of the attendance dashboard.
