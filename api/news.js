const ALLOWED = new Set(['science', 'technology', 'general', 'business', 'health'])

export default async function handler(request, response) {
  const url = new URL(request.url, `https://${request.headers.host}`)
  const category = ALLOWED.has(url.searchParams.get('category')) ? url.searchParams.get('category') : 'science'
  const page = clampPage(url.searchParams.get('page'))
  const gnewsKey = process.env.GNEWS_API_KEY || process.env.VITE_GNEWS_API_KEY
  const newsApiKey = process.env.NEWS_API_KEY || process.env.VITE_NEWS_API_KEY

  if (gnewsKey) {
    await sendGNews(response, category, gnewsKey, page)
    return
  }

  if (newsApiKey) {
    await sendNewsApi(response, category, newsApiKey, page)
    return
  }

  response.status(400).json({ error: 'Missing GNEWS_API_KEY/VITE_GNEWS_API_KEY or NEWS_API_KEY/VITE_NEWS_API_KEY' })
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
    response.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=300')
    response.status(200).json({ articles: data.articles || [], status: 'gnews' })
  } catch (error) {
    response.status(502).json({ error: error.message || 'Could not fetch GNews articles' })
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
    response.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=300')
    response.status(200).json({ articles: data.articles || [], status: 'newsapi' })
  } catch (error) {
    response.status(502).json({ error: error.message || 'Could not fetch NewsAPI articles' })
  }
}
