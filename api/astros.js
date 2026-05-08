export default async function handler(_request, response) {
  try {
    const upstream = await fetch('http://api.open-notify.org/astros.json')
    if (!upstream.ok) throw new Error(`Astronaut upstream failed: ${upstream.status}`)
    const data = await upstream.json()
    response.status(200).json(data)
  } catch (error) {
    response.status(502).json({ error: error.message || 'Could not fetch astronauts' })
  }
}
