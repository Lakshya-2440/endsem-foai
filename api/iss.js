export default async function handler(_request, response) {
  try {
    const upstream = await fetch('http://api.open-notify.org/iss-now.json')
    if (!upstream.ok) throw new Error(`ISS upstream failed: ${upstream.status}`)
    const data = await upstream.json()
    response.status(200).json({
      latitude: Number(data.iss_position.latitude),
      longitude: Number(data.iss_position.longitude),
      timestamp: data.timestamp,
    })
  } catch (error) {
    response.status(502).json({ error: error.message || 'Could not fetch ISS position' })
  }
}
