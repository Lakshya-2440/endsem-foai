# Real-Time ISS & News Dashboard

React + Vite dashboard for live ISS tracking, latest news, charts, and dashboard-only AI chat.

## Features

- ISS position refreshes every 15 seconds.
- Leaflet map with custom ISS marker and last 15-position trajectory.
- Haversine speed calculation with last 30 speed points chart.
- People in space count/list from Open Notify.
- 10 latest news cards, 5 each from science and technology.
- News search, sort, refresh per category, and 15-minute localStorage cache.
- Doughnut chart for news distribution; click a slice to filter.
- Floating AI chatbot using `mistralai/Mistral-7B-Instruct-v0.2`.
- Chat restricted to loaded dashboard data only.
- Dark/light theme persisted in localStorage.
- Loading, error, retry, and toast states.

## Local setup

```bash
npm install
cp .env.example .env
npm run dev
```

Add keys to `.env`:

```bash
VITE_NEWS_API_KEY=your_newsapi_key_here
VITE_AI_TOKEN=your_huggingface_token_here
VITE_GNEWS_API_KEY=your_gnews_key_here
VITE_AI_MODEL=mistralai/Mistral-7B-Instruct-v0.2
VITE_TOGETHER_API_KEY=your_together_key_for_exact_mistral_here
VITE_OPENROUTER_API_KEY=your_openrouter_key_for_exact_mistral_here
```

For Vercel, add these environment variables in the dashboard:

```bash
VITE_NEWS_API_KEY=your_newsapi_key_here
VITE_AI_TOKEN=your_huggingface_token_here
```

Optional safer server-side aliases are also supported:

```bash
NEWS_API_KEY=your_newsapi_key_here
AI_TOKEN=your_huggingface_token_here
GNEWS_API_KEY=your_gnews_key_here
AI_MODEL=mistralai/Mistral-7B-Instruct-v0.2
TOGETHER_API_KEY=your_together_key_for_exact_mistral_here
OPENROUTER_API_KEY=your_openrouter_key_for_exact_mistral_here
```

## Deploy

```bash
npm i -g vercel
vercel login
vercel
vercel --prod
```

## Assignment answer

LLM model used: `mistralai/Mistral-7B-Instruct-v0.2`.

Why: it is the required Hugging Face instruct model for this assignment, works well for concise question-answering, and can follow strict instructions to answer only from the provided dashboard context.
