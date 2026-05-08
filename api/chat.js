const DEFAULT_MODEL = 'mistralai/Mistral-7B-Instruct-v0.2'

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    response.status(405).json({ error: 'Method not allowed' })
    return
  }

  const model = process.env.AI_MODEL || process.env.VITE_AI_MODEL || DEFAULT_MODEL

  try {
    const { prompt, dashboardContext } = request.body || {}
    if (!prompt || !dashboardContext) {
      response.status(400).json({ error: 'Missing prompt or dashboardContext' })
      return
    }

    const raw = await callMistralProvider({
      model,
      messages: buildMessages(prompt, dashboardContext),
      hfToken: process.env.AI_TOKEN || process.env.VITE_AI_TOKEN || process.env.HUGGINGFACE_API_KEY,
      togetherToken: process.env.TOGETHER_API_KEY || process.env.VITE_TOGETHER_API_KEY,
      openRouterToken: process.env.OPENROUTER_API_KEY || process.env.VITE_OPENROUTER_API_KEY,
    })
    response.status(200).json({ answer: cleanAnswer(raw || 'I can answer only from the dashboard data.') })
  } catch (error) {
    response.status(502).json({ error: error.message || 'Could not fetch AI answer' })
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
