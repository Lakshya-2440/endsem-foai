import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react(), localApiPlugin(env)],
  }
})

const DEFAULT_MODEL = 'mistralai/Mistral-7B-Instruct-v0.2'
const ALLOWED_NEWS = new Set(['science', 'technology', 'general', 'business', 'health'])

function localApiPlugin(env) {
  return {
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use('/api/iss', async (_request, response) => {
        try {
          const upstream = await fetch('http://api.open-notify.org/iss-now.json')
          if (!upstream.ok) throw new Error(`ISS upstream failed: ${upstream.status}`)
          const data = await upstream.json()
          sendJson(response, 200, {
            latitude: Number(data.iss_position.latitude),
            longitude: Number(data.iss_position.longitude),
            timestamp: data.timestamp,
          })
        } catch (error) {
          sendJson(response, 502, { error: error.message || 'Could not fetch ISS position' })
        }
      })

      server.middlewares.use('/api/astros', async (_request, response) => {
        try {
          const upstream = await fetch('http://api.open-notify.org/astros.json')
          if (!upstream.ok) throw new Error(`Astronaut upstream failed: ${upstream.status}`)
          sendJson(response, 200, await upstream.json())
        } catch (error) {
          sendJson(response, 502, { error: error.message || 'Could not fetch astronauts' })
        }
      })

      server.middlewares.use('/api/news', async (request, response) => {
        const url = new URL(request.url, 'http://localhost')
        const category = ALLOWED_NEWS.has(url.searchParams.get('category')) ? url.searchParams.get('category') : 'science'
        const page = clampPage(url.searchParams.get('page'))
        const gnewsKey = env.GNEWS_API_KEY || env.VITE_GNEWS_API_KEY
        const newsApiKey = env.NEWS_API_KEY || env.VITE_NEWS_API_KEY

        if (gnewsKey) {
          await sendGNews(response, category, gnewsKey, page)
          return
        }

        if (newsApiKey) {
          await sendNewsApi(response, category, newsApiKey, page)
          return
        }

        sendJson(response, 400, { error: 'Missing GNEWS_API_KEY/VITE_GNEWS_API_KEY or NEWS_API_KEY/VITE_NEWS_API_KEY' })
      })

      server.middlewares.use('/api/chat', async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'Method not allowed' })
          return
        }

        let body
        try {
          body = await readJsonBody(request)
        } catch {
          sendJson(response, 400, { error: 'Invalid JSON body' })
          return
        }

        const { prompt, dashboardContext } = body
        if (!prompt || !dashboardContext) {
          sendJson(response, 400, { error: 'Missing prompt or dashboardContext' })
          return
        }

        const model = env.AI_MODEL || env.VITE_AI_MODEL || DEFAULT_MODEL

        try {
          const raw = await callMistralProvider({
            model,
            messages: buildMessages(prompt, dashboardContext),
            hfToken: env.AI_TOKEN || env.VITE_AI_TOKEN || env.HUGGINGFACE_API_KEY,
            togetherToken: env.TOGETHER_API_KEY || env.VITE_TOGETHER_API_KEY,
            openRouterToken: env.OPENROUTER_API_KEY || env.VITE_OPENROUTER_API_KEY,
          })
          sendJson(response, 200, { answer: cleanAnswer(raw || 'I can answer only from the dashboard data.') })
        } catch (error) {
          sendJson(response, 502, { error: error.message || 'Could not fetch AI answer' })
        }
      })
    },
  }
}

function buildMessages(prompt, dashboardContext) {
  return [
    {
      role: 'system',
      content: [
        'You are dashboard chatbot.',
        'Use model mistralai/Mistral-7B-Instruct-v0.2 only.',
        'Answer ONLY from DASHBOARD_DATA.',
        'If answer is not in DASHBOARD_DATA, say: I can answer only from the dashboard data.',
        'Do not use outside knowledge. Be concise.',
        `DASHBOARD_DATA: ${JSON.stringify(dashboardContext).slice(0, 9000)}`,
      ].join('\n'),
    },
    { role: 'user', content: prompt },
  ]
}

async function callMistralProvider({ model, messages, hfToken, togetherToken, openRouterToken }) {
  const errors = []
  const body = { model, messages, max_tokens: 220, temperature: 0.2 }

  if (hfToken) {
    try {
      return await chatCompletion('https://router.huggingface.co/v1/chat/completions', hfToken, body)
    } catch (error) {
      errors.push(`HF: ${error.message}`)
    }

    try {
      return await chatCompletion('https://router.huggingface.co/v1/chat/completions', hfToken, {
        ...body,
        model: `${model}:featherless-ai`,
      })
    } catch (error) {
      errors.push(`HF Featherless: ${error.message}`)
    }
  }

  if (togetherToken) {
    try {
      return await chatCompletion('https://api.together.xyz/v1/chat/completions', togetherToken, body)
    } catch (error) {
      errors.push(`Together: ${error.message}`)
    }
  }

  if (openRouterToken) {
    try {
      return await chatCompletion('https://openrouter.ai/api/v1/chat/completions', openRouterToken, {
        ...body,
        model: 'mistralai/mistral-7b-instruct-v0.1',
      })
    } catch (error) {
      errors.push(`OpenRouter: ${error.message}`)
    }
  }

  throw new Error(errors.length ? errors.join(' | ') : 'Need HF token with enabled Mistral provider, or TOGETHER_API_KEY/OPENROUTER_API_KEY for exact Mistral v0.2.')
}

async function chatCompletion(url, token, body) {
  const upstream = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await upstream.text()
  const data = JSON.parse(text)
  if (!upstream.ok) throw new Error(formatApiError(data.error) || data.message || `${upstream.status}`)
  return data.choices?.[0]?.message?.content
}

function clampPage(value) {
  const page = Number(value || '1')
  if (!Number.isFinite(page)) return 1
  return Math.min(Math.max(Math.trunc(page), 1), 5)
}

async function sendGNews(response, category, apiKey, page) {
  try {
    const upstreamUrl = new URL('https://gnews.io/api/v4/top-headlines')
    upstreamUrl.searchParams.set('category', category)
    upstreamUrl.searchParams.set('lang', 'en')
    upstreamUrl.searchParams.set('country', 'us')
    upstreamUrl.searchParams.set('max', '5')
    upstreamUrl.searchParams.set('page', String(page))
    upstreamUrl.searchParams.set('apikey', apiKey)

    const upstream = await fetch(upstreamUrl)
    const data = await upstream.json()
    if (!upstream.ok || data.errors) throw new Error(data.errors?.[0] || data.message || `GNews failed: ${upstream.status}`)
    sendJson(response, 200, { articles: data.articles || [], status: 'gnews', page })
  } catch (error) {
    sendJson(response, 502, { error: error.message || 'Could not fetch GNews articles' })
  }
}

async function sendNewsApi(response, category, apiKey, page) {
  try {
    const upstreamUrl = new URL('https://newsapi.org/v2/top-headlines')
    upstreamUrl.searchParams.set('country', 'us')
    upstreamUrl.searchParams.set('category', category)
    upstreamUrl.searchParams.set('pageSize', '5')
    upstreamUrl.searchParams.set('page', String(page))
    upstreamUrl.searchParams.set('apiKey', apiKey)

    const upstream = await fetch(upstreamUrl)
    const data = await upstream.json()
    if (!upstream.ok) throw new Error(data.message || `NewsAPI failed: ${upstream.status}`)
    sendJson(response, 200, { articles: data.articles || [], status: 'newsapi' })
  } catch (error) {
    sendJson(response, 502, { error: error.message || 'Could not fetch NewsAPI articles' })
  }
}

function sendJson(response, status, body) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(body))
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let raw = ''
    request.on('data', (chunk) => {
      raw += chunk
    })
    request.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (error) {
        reject(error)
      }
    })
    request.on('error', reject)
  })
}

function cleanAnswer(answer) {
  return String(answer)
    .replace(/<\/?s>/g, '')
    .replace(/\[\/?INST\]/g, '')
    .trim()
    .slice(0, 1200)
}

function formatApiError(error) {
  if (!error) return ''
  if (typeof error === 'string') return error
  return error.message || JSON.stringify(error)
}
