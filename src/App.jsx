import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet'
import { ArcElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, LineElement, PointElement, Tooltip as ChartTooltip } from 'chart.js'
import { Doughnut, Line } from 'react-chartjs-2'
import { Bot, Globe2, Moon, RefreshCw, Search, Send, Sun, Trash2, X } from 'lucide-react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, ArcElement, ChartTooltip, Legend)

const ISS_INTERVAL_MS = 15000
const NEWS_CACHE_MS = 15 * 60 * 1000
const NEWS_CACHE_VERSION = 3
const MAX_PATH_POINTS = 15
const MAX_SPEED_POINTS = 30
const NEWS_CATEGORIES = ['science', 'technology']
const FALLBACK_NEWS_IMAGE = 'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=900&q=80'

const issIcon = L.divIcon({
  className: 'iss-marker',
  html: '<div class="iss-marker-dot">ISS</div>',
  iconSize: [56, 56],
  iconAnchor: [28, 28],
})

function readStorage(key, fallback) {
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) : fallback
  } catch {
    return fallback
  }
}

function writeStorage(key, value) {
  localStorage.setItem(key, JSON.stringify(value))
}

function haversineKm(a, b) {
  const radius = 6371
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * radius * Math.asin(Math.sqrt(h))
}

function formatTime(value) {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function formatDate(value) {
  if (!value) return 'Unknown date'
  return new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

function oceanGuess(lat, lng) {
  if (lat > -60 && lat < 70 && lng > -70 && lng < 20) return 'Atlantic Ocean region'
  if (lat > -60 && lat < 65 && (lng > 120 || lng < -70)) return 'Pacific Ocean region'
  if (lat > -55 && lat < 30 && lng > 20 && lng < 120) return 'Indian Ocean region'
  if (lat > 65) return 'Arctic region'
  if (lat < -60) return 'Southern Ocean region'
  return 'Remote Earth region'
}

async function fetchJson(url, options) {
  const response = await fetch(url, options)
  if (!response.ok) throw new Error(`Request failed: ${response.status}`)
  return response.json()
}

async function fetchIssPosition() {
  try {
    const data = await fetchJson('/api/iss')
    return {
      lat: Number(data.latitude ?? data.iss_position?.latitude),
      lng: Number(data.longitude ?? data.iss_position?.longitude),
      timestamp: Number(data.timestamp ?? Date.now() / 1000) * 1000,
    }
  } catch {
    const data = await fetchJson('https://api.wheretheiss.at/v1/satellites/25544')
    return { lat: Number(data.latitude), lng: Number(data.longitude), timestamp: Date.now() }
  }
}

async function fetchAstros() {
  try {
    const data = await fetchJson('/api/astros')
    return { count: data.number ?? 0, people: data.people ?? [] }
  } catch {
    return { count: 0, people: [], error: 'Astronaut API unavailable. Retry after deploy proxy or network recovery.' }
  }
}

async function reverseGeocode(lat, lng) {
  try {
    const data = await fetchJson(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=5`,
      { headers: { Accept: 'application/json' } },
    )
    const address = data.address ?? {}
    return data.name || address.city || address.town || address.state || address.country || oceanGuess(lat, lng)
  } catch {
    return oceanGuess(lat, lng)
  }
}

function getNextNewsPage(category, force) {
  if (!force) return 1
  const key = `news:page:${category}`
  const current = Number(localStorage.getItem(key) || '1')
  return current >= 5 ? 1 : current + 1
}

function commitNewsPage(category, page, force) {
  if (force) localStorage.setItem(`news:page:${category}`, String(page))
}

async function fetchNewsCategory(category, force = false, page = 1) {
  const cacheKey = `news:${category}`
  const cached = readStorage(cacheKey, null)
  const cachedArticles = cached?.articles ?? []
  const hasDemoFallback = cachedArticles.some((article) => article.source === 'Demo News Feed' || article.author === 'Dashboard fallback')
  if (!force && !hasDemoFallback && cached?.version === NEWS_CACHE_VERSION && Date.now() - cached.savedAt < NEWS_CACHE_MS) return cachedArticles

  try {
    const data = await fetchJson(`/api/news?category=${category}&page=${page}`)
    const articles = normalizeArticles(data.articles ?? data.results ?? [], category)
    writeStorage(cacheKey, { version: NEWS_CACHE_VERSION, savedAt: Date.now(), articles })
    return articles
  } catch (error) {
    if (!force && !hasDemoFallback && cachedArticles.length) return cachedArticles
    throw new Error(`${category}: ${error.message || 'News API failed'}`, { cause: error })
  }
}

function normalizeArticles(items, category) {
  return items.slice(0, 5).map((item, index) => ({
    id: `${category}-${index}-${item.url || item.title || 'article'}`,
    category,
    title: item.title || 'Untitled article',
    source: item.source?.name || item.sourceCountry || item.domain || item.source || 'Unknown source',
    author: item.author || 'Unknown author',
    date: item.publishedAt || item.seendate || item.date || new Date().toISOString(),
    image: item.urlToImage || item.image || item.socialimage || FALLBACK_NEWS_IMAGE,
    description: item.description || item.summary || item.body || item.content || 'No short description available.',
    url: item.url || '#',
  }))
}

function MapUpdater({ center }) {
  const map = useMap()

  useEffect(() => {
    if (center) map.setView(center, map.getZoom(), { animate: true })
  }, [center, map])

  return null
}

function StatCard({ label, value, detail }) {
  return (
    <div className="stat-card">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail ? <small>{detail}</small> : null}
    </div>
  )
}

function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark')
  const [iss, setIss] = useState(null)
  const [positions, setPositions] = useState(() => readStorage('iss:positions', []))
  const [speedPoints, setSpeedPoints] = useState(() => readStorage('iss:speeds', []))
  const [locationName, setLocationName] = useState('Locating...')
  const [issLoading, setIssLoading] = useState(true)
  const [issError, setIssError] = useState('')
  const [astros, setAstros] = useState({ count: 0, people: [] })
  const [news, setNews] = useState([])
  const [newsLoading, setNewsLoading] = useState(false)
  const [newsError, setNewsError] = useState('')
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState('date')
  const [activeCategory, setActiveCategory] = useState('all')
  const [toast, setToast] = useState('')
  const [chatOpen, setChatOpen] = useState(false)
  const [messages, setMessages] = useState(() => readStorage('chat:messages', [
    { role: 'assistant', content: 'Ask about current ISS position, speed, astronauts, or loaded news.' },
  ]))
  const [chatText, setChatText] = useState('')
  const [chatTyping, setChatTyping] = useState(false)
  const geocodeTimer = useRef(null)

  const latestSpeed = speedPoints.at(-1)?.speed ?? 0

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('theme', theme)
  }, [theme])

  useEffect(() => {
    for (const category of NEWS_CATEGORIES) {
      const cached = readStorage(`news:${category}`, null)
      const hasDemoFallback = cached?.articles?.some((article) => article.source === 'Demo News Feed' || article.author === 'Dashboard fallback')
      if (hasDemoFallback || cached?.version !== NEWS_CACHE_VERSION) localStorage.removeItem(`news:${category}`)
    }
  }, [])

  useEffect(() => {
    writeStorage('chat:messages', messages.slice(-30))
  }, [messages])

  const showToast = useCallback((message) => {
    setToast(message)
    setTimeout(() => setToast(''), 2600)
  }, [])

  const loadIss = useCallback(async (manual = false) => {
    setIssLoading(true)
    setIssError('')
    try {
      const next = await fetchIssPosition()
      if (!Number.isFinite(next.lat) || !Number.isFinite(next.lng)) throw new Error('Invalid ISS position')

      setIss(next)
      setPositions((current) => {
        const previous = current.at(-1)
        const enriched = { ...next, speed: previous ? haversineKm(previous, next) / ((next.timestamp - previous.timestamp) / 3600000) : latestSpeed }
        const updated = [...current, enriched].slice(-MAX_PATH_POINTS)
        writeStorage('iss:positions', updated)

        if (previous && Number.isFinite(enriched.speed)) {
          setSpeedPoints((points) => {
            const nextPoints = [...points, { time: next.timestamp, speed: Math.round(enriched.speed) }].slice(-MAX_SPEED_POINTS)
            writeStorage('iss:speeds', nextPoints)
            return nextPoints
          })
        }

        return updated
      })

      clearTimeout(geocodeTimer.current)
      geocodeTimer.current = setTimeout(async () => setLocationName(await reverseGeocode(next.lat, next.lng)), 300)
      if (manual) showToast('ISS data refreshed')
    } catch (error) {
      setIssError(error.message || 'Could not fetch ISS position')
    } finally {
      setIssLoading(false)
    }
  }, [latestSpeed, showToast])

  const loadAstros = useCallback(async () => {
    const data = await fetchAstros()
    setAstros(data)
  }, [])

  const loadNews = useCallback(async (category = null, force = false) => {
    setNewsLoading(true)
    setNewsError('')
    try {
      const categories = category ? [category] : NEWS_CATEGORIES
      const results = []
      for (const item of categories) {
        const page = getNextNewsPage(item, force)
        const result = await fetchNewsCategory(item, force, page)
          .then((value) => ({ status: 'fulfilled', value, category: item, page }))
          .catch((reason) => ({ status: 'rejected', reason, category: item, page }))
        if (result.status === 'fulfilled') commitNewsPage(item, page, force)
        results.push(result)
        if (force && categories.length > 1) await new Promise((resolve) => setTimeout(resolve, 1300))
      }
      const loaded = results
        .filter((result) => result.status === 'fulfilled')
        .map((result) => result.value)
      const failed = results
        .filter((result) => result.status === 'rejected')
        .map((result) => result.reason?.message || 'News API failed')

      if (!loaded.length && failed.length) throw new Error(failed.join(', '))

      setNews((current) => {
        const keep = category ? current.filter((article) => article.category !== category) : []
        const unique = new Map()
        for (const article of [...keep, ...loaded.flat()]) {
          unique.set(article.id, article)
        }
        return [...unique.values()].slice(0, 10)
      })
      if (failed.length) {
        setNewsError(`Some news APIs rate-limited. Showing latest cached articles. ${failed.join(', ')}`)
      }
      showToast(category ? `${category} news refreshed` : failed.length ? 'News partially refreshed' : 'News refreshed')
    } catch (error) {
      setNewsError(error.message || 'Could not fetch news')
    } finally {
      setNewsLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    const start = setTimeout(() => {
      loadIss()
      loadAstros()
      loadNews()
    }, 0)
    const timer = setInterval(loadIss, ISS_INTERVAL_MS)
    return () => {
      clearTimeout(start)
      clearInterval(timer)
      clearTimeout(geocodeTimer.current)
    }
  }, [loadAstros, loadIss, loadNews])

  const filteredNews = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...news]
      .filter((article) => activeCategory === 'all' || article.category === activeCategory)
      .filter((article) => !q || `${article.title} ${article.source} ${article.description}`.toLowerCase().includes(q))
      .sort((a, b) => (sortBy === 'source' ? a.source.localeCompare(b.source) : new Date(b.date) - new Date(a.date)))
  }, [activeCategory, news, query, sortBy])

  const dashboardContext = useMemo(() => ({
    iss: {
      latitude: iss?.lat,
      longitude: iss?.lng,
      speedKmh: Math.round(latestSpeed),
      locationName,
      trackedPositions: positions.length,
    },
    astronauts: astros,
    news: filteredNews.map(({ title, source, author, date, description, category }) => ({ title, source, author, date, description, category })),
  }), [astros, filteredNews, iss, latestSpeed, locationName, positions.length])

  const sendChat = async (event) => {
    event.preventDefault()
    const prompt = chatText.trim()
    if (!prompt) return

    const nextMessages = [...messages, { role: 'user', content: prompt }].slice(-30)
    setMessages(nextMessages)
    setChatText('')
    setChatTyping(true)

    try {
      const data = await fetchJson('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, dashboardContext }),
      })
      setMessages((current) => [...current, { role: 'assistant', content: data.answer }].slice(-30))
    } catch {
      setMessages((current) => [...current, { role: 'assistant', content: 'AI API error. Check Hugging Face token/model access.' }].slice(-30))
    } finally {
      setChatTyping(false)
    }
  }

  const speedChartData = {
    labels: speedPoints.map((point) => formatTime(point.time)),
    datasets: [{
      label: 'ISS speed km/h',
      data: speedPoints.map((point) => point.speed),
      borderColor: '#f97316',
      backgroundColor: 'rgba(249, 115, 22, 0.18)',
      tension: 0.35,
      pointRadius: 3,
    }],
  }

  const distributionData = {
    labels: NEWS_CATEGORIES,
    datasets: [{
      data: NEWS_CATEGORIES.map((category) => news.filter((article) => article.category === category).length),
      backgroundColor: ['#14b8a6', '#f97316'],
      borderWidth: 0,
    }],
  }

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { labels: { color: theme === 'dark' ? '#dbeafe' : '#1f2937' } } },
    scales: {
      x: { ticks: { color: theme === 'dark' ? '#b6c3d1' : '#4b5563' }, grid: { color: 'rgba(148, 163, 184, 0.18)' } },
      y: { ticks: { color: theme === 'dark' ? '#b6c3d1' : '#4b5563' }, grid: { color: 'rgba(148, 163, 184, 0.18)' } },
    },
  }

  return (
    <main className="app-shell">
      {toast ? <div className="toast">{toast}</div> : null}
      <header className="topbar">
        <div>
          <p className="eyebrow">Real-time orbital dashboard</p>
          <h1>ISS, Space Crew, News, and AI</h1>
        </div>
        <button className="icon-btn" type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme">
          {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
        </button>
      </header>

      <section className="dashboard-grid">
        <article className="panel map-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Live every 15 seconds</p>
              <h2>ISS Position</h2>
            </div>
            <button className="text-btn" type="button" onClick={() => loadIss(true)}>
              <RefreshCw size={16} /> Refresh
            </button>
          </div>
          {issError ? <ErrorState message={issError} onRetry={() => loadIss(true)} /> : null}
          {!iss && issLoading ? <div className="map-skeleton shimmer" /> : null}
          {iss ? (
            <MapContainer center={[iss.lat, iss.lng]} zoom={3} minZoom={2} className="iss-map" worldCopyJump>
              <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
              <MapUpdater center={[iss.lat, iss.lng]} />
              <Polyline positions={positions.map((point) => [point.lat, point.lng])} color="#f97316" weight={4} />
              <Marker position={[iss.lat, iss.lng]} icon={issIcon}>
                <Tooltip direction="top">ISS: {iss.lat.toFixed(2)}, {iss.lng.toFixed(2)}</Tooltip>
                <Popup>
                  <strong>International Space Station</strong><br />
                  {locationName}<br />
                  Speed: {Math.round(latestSpeed).toLocaleString()} km/h
                </Popup>
              </Marker>
            </MapContainer>
          ) : null}
        </article>

        <aside className="panel stats-panel">
          <div className="panel-heading compact">
            <h2>Telemetry</h2>
            {issLoading ? <span className="pulse-dot" /> : null}
          </div>
          <div className="stats-grid">
            <StatCard label="Latitude" value={iss ? iss.lat.toFixed(4) : '--'} />
            <StatCard label="Longitude" value={iss ? iss.lng.toFixed(4) : '--'} />
            <StatCard label="Speed" value={`${Math.round(latestSpeed).toLocaleString()} km/h`} detail="Haversine estimate" />
            <StatCard label="Current location" value={locationName} />
            <StatCard label="Positions tracked" value={positions.length} detail="Last 15 on map" />
            <StatCard label="People in space" value={astros.count || astros.people.length || '--'} detail={astros.error ? 'Retry after deploy' : 'Live crew count'} />
          </div>
          <div className="crew-list">
            {(astros.people.length ? astros.people : [{ name: 'Crew list unavailable', craft: 'API pending' }]).map((person) => (
              <span key={`${person.name}-${person.craft}`}>{person.name} <small>{person.craft}</small></span>
            ))}
          </div>
        </aside>
      </section>

      <section className="visual-grid">
        <article className="panel chart-panel">
          <h2>ISS Speed Trend</h2>
          <div className="chart-box">
            <Line data={speedChartData} options={chartOptions} />
          </div>
        </article>
        <article className="panel chart-panel">
          <h2>News Distribution</h2>
          <div className="chart-box">
            <Doughnut
              data={distributionData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom', labels: { color: theme === 'dark' ? '#dbeafe' : '#1f2937' } } },
                onClick: (_event, elements) => {
                  if (elements[0]) setActiveCategory(NEWS_CATEGORIES[elements[0].index])
                },
              }}
            />
          </div>
        </article>
      </section>

      <section className="panel news-panel">
        <div className="panel-heading news-heading">
          <div>
            <p className="eyebrow">5 articles per category, 10 total</p>
            <h2>Latest News</h2>
          </div>
          <div className="news-actions">
            {NEWS_CATEGORIES.map((category) => (
              <button className="text-btn" key={category} type="button" onClick={() => loadNews(category, true)}>
                <RefreshCw size={15} /> {category}
              </button>
            ))}
          </div>
        </div>

        <div className="filters">
          <label className="search-box">
            <Search size={18} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search loaded articles" />
          </label>
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
            <option value="date">Sort by date</option>
            <option value="source">Sort by source</option>
          </select>
          <select value={activeCategory} onChange={(event) => setActiveCategory(event.target.value)}>
            <option value="all">All categories</option>
            {NEWS_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
          </select>
          <button className="text-btn" type="button" onClick={() => loadNews(null, true)}>
            <RefreshCw size={16} /> Refresh all
          </button>
        </div>

        {newsError ? <ErrorState message={newsError} onRetry={() => loadNews(null, true)} /> : null}
        {newsLoading && !news.length ? <SkeletonNews /> : null}
        <div className="news-grid">
          {filteredNews.map((article) => <NewsCard key={article.id} article={article} />)}
        </div>
      </section>

      <button className="chat-fab" type="button" onClick={() => setChatOpen(true)} aria-label="Open dashboard chatbot">
        <Bot size={24} />
      </button>

      {chatOpen ? (
        <section className="chat-window">
          <header>
            <div>
              <strong>Dashboard AI</strong>
              <small>Answers only from loaded ISS + news data</small>
            </div>
            <div className="chat-header-actions">
              <button type="button" onClick={() => setMessages([])} aria-label="Clear chat"><Trash2 size={17} /></button>
              <button type="button" onClick={() => setChatOpen(false)} aria-label="Close chat"><X size={18} /></button>
            </div>
          </header>
          <div className="chat-messages">
            {messages.map((message, index) => (
              <div className={`chat-message ${message.role}`} key={`${message.role}-${index}`}>{message.content}</div>
            ))}
            {chatTyping ? <div className="typing">AI typing...</div> : null}
          </div>
          <form onSubmit={sendChat} className="chat-form">
            <input value={chatText} onChange={(event) => setChatText(event.target.value)} placeholder="Ask about dashboard data" />
            <button type="submit" aria-label="Send message"><Send size={18} /></button>
          </form>
        </section>
      ) : null}
    </main>
  )
}

function ErrorState({ message, onRetry }) {
  return (
    <div className="error-state">
      <Globe2 size={18} />
      <span>{message}</span>
      <button type="button" onClick={onRetry}>Retry</button>
    </div>
  )
}

function SkeletonNews() {
  return (
    <div className="news-grid">
      {Array.from({ length: 4 }).map((_, index) => <div className="news-card skeleton shimmer" key={index} />)}
    </div>
  )
}

function NewsCard({ article }) {
  return (
    <article className="news-card">
      <img src={article.image} alt="" loading="lazy" onError={(event) => { event.currentTarget.src = FALLBACK_NEWS_IMAGE }} />
      <div>
        <span className="category-pill">{article.category}</span>
        <h3>{article.title}</h3>
        <p>{article.description}</p>
        <div className="article-meta">
          <span>{article.source}</span>
          <span>{article.author}</span>
          <span>{formatDate(article.date)}</span>
        </div>
        <a className="read-more" href={article.url} target="_blank" rel="noreferrer">Read More</a>
      </div>
    </article>
  )
}

export default App
