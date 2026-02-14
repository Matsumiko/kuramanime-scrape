import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import * as cheerio from 'cheerio';
import 'dotenv/config';

// =====================
// KONFIGURASI ENV
// =====================
const PORT = Number(process.env.PORT) || 3000;
const CREATOR = process.env.CREATOR || "Fadzdigital";
const BASE_URL = process.env.KURAMANIME_BASE_URL || 'https://v14.kuramanime.tel';
const PROXY_URL = 'https://cors.caliph.my.id/';
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 16; NX729J) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.7499.34 Mobile Safari/537.36';

// =====================
// HELPER FETCH
// =====================
const fetchKurama = async (endpoint: string, params: Record<string, any> = {}, forceHtml = false) => {
  // Handle jika endpoint sudah berupa full URL (kasus pagination)
  const url = new URL(endpoint.startsWith('http') ? endpoint : `${BASE_URL}${endpoint}`);
  
  Object.keys(params).forEach(key => {
    if (params[key] !== undefined) url.searchParams.append(key, params[key]);
  });
  
  const proxiedUrl = `${PROXY_URL}${url.toString()}`;

  try {
    const res = await fetch(proxiedUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Origin': BASE_URL,
        'Referer': BASE_URL
      },
    });

    if (!res.ok) throw new Error(`HTTP Error ${res.status}`);
    return forceHtml ? await res.text() : await res.json();
  } catch (error: any) {
    console.error("❌ Fetch Error:", error.message);
    throw error;
  }
};

// =====================
// LOGIC MAPPING (JSON)
// =====================
const mapAnimeData = (raw: any) => {
    if (!raw || (!raw.id && !raw.title)) return null;
    return {
        judul: raw.title,
        thumb: raw.image_url || raw.image,
        type: raw.type,
        quality: raw.quality,
        episode: raw.episode,
        score: raw.score,
        status: raw.status,
        url: `${BASE_URL}/anime/${raw.id}/${raw.slug}`
    };
};

// =====================
// SCRAPER: DETAIL PAGE
// =====================
function scrapeDetail(html: string) {
  const $ = cheerio.load(html);
  
  const judul = $('.anime__details__title h3').text().trim();
  const alt_title = $('.anime__details__title span').text().trim();
  
  // Fix Image Fallback
  let thumb = $('.anime__details__pic').attr('data-setbg') || $('.anime__details__pic img').attr('src') || '';
  if (thumb && !thumb.startsWith('http')) thumb = `${BASE_URL}${thumb}`;
  
  const sinopsis = $('#synopsisField').text().trim();
  const info: Record<string, string> = {};
  
  // Fix Text Cleaning (Regex)
  $('.anime__details__widget ul li').each((_, el) => {
    const raw = $(el).text();
    const parts = raw.split(':');
    if (parts.length >= 2) {
        const k = parts[0].trim();
        const v = parts.slice(1).join(':').replace(/\s+/g, ' ').trim();
        info[k] = v;
    }
  });

  const episode_list: any[] = [];
  const epsContent = $('#episodeLists').attr('data-content');
  
  // Logic ambil episode dari data-content atau list biasa
  const targetEps = epsContent ? cheerio.load(epsContent)('a') : $('#episode_list li a');

  targetEps.each((_, el) => {
      // Clean judul episode juga
      const $el = epsContent ? cheerio.load(epsContent)(el) : $(el);
      const t = $el.text().replace(/\s+/g, ' ').trim();
      const l = $el.attr('href');
      if (l) episode_list.push({ title: t, link: l });
  });

  return { judul, alt_title, thumb, sinopsis, info, episode_list };
}

// =====================
// ROUTES
// =====================
const app = new Hono();
const api = new Hono();

app.onError((err, c) => c.json({ status: false, creator: CREATOR, msg: err.message }, 500));

// INDEX: List Endpoint
api.get('/', (c) => {
  return c.json({
    status: true,
    message: "Kuramanime API V14 Lite Mode",
    creator: CREATOR,
    endpoints: {
      home: "/api/kuramanime/home",
      search: "/api/kuramanime/search?q=query",
      ongoing: "/api/kuramanime/ongoing",
      detail: "/api/kuramanime/detail?url=url_anime",
      schedule: "/api/kuramanime/schedule"
    }
  });
});

// 1. HOME
api.get('/home', async (c) => {
  try {
    const data: any = await fetchKurama('/', { need_json: true });
    return c.json({ 
        status: true, creator: CREATOR, 
        data: {
            ongoing: data.ongoingAnimes?.data?.map(mapAnimeData).filter(Boolean) || [],
            finished: data.finishedAnimes?.data?.map(mapAnimeData).filter(Boolean) || [],
            movies: data.movieAnimes?.data?.map(mapAnimeData).filter(Boolean) || []
        } 
    });
  } catch (e: any) {
    return c.json({ status: false, creator: CREATOR, msg: e.message }, 500);
  }
});

// 2. SEARCH
api.get('/search', async (c) => {
  try {
    const q = c.req.query('q');
    const page = c.req.query('page') || '1';
    if (!q) return c.json({ status: false, msg: 'Query required' }, 400);

    const data: any = await fetchKurama('/anime', { search: q, page, need_json: true });
    const results = data.animes?.data?.map(mapAnimeData).filter(Boolean) || [];
    
    return c.json({ status: true, creator: CREATOR, data: results });
  } catch (e: any) {
    return c.json({ status: false, creator: CREATOR, msg: e.message }, 500);
  }
});

// 3. DETAIL
api.get('/detail', async (c) => {
  try {
    const url = c.req.query('url');
    if (!url) return c.json({ status: false, msg: 'URL required' }, 400);
    const path = url.startsWith('http') ? url.replace(BASE_URL, '') : url;

    const html = await fetchKurama(path, {}, true);
    const data = scrapeDetail(html);
    
    return c.json({ status: true, creator: CREATOR, data });
  } catch (e: any) {
    return c.json({ status: false, creator: CREATOR, msg: e.message }, 500);
  }
});

// 4. ONGOING
api.get('/ongoing', async (c) => {
    try {
      const page = c.req.query('page') || '1';
      const data: any = await fetchKurama('/quick/ongoing', { page, need_json: true });
      const results = (data.animes?.data || data.ongoingAnimes?.data || []).map(mapAnimeData).filter(Boolean);
      return c.json({ status: true, creator: CREATOR, data: results });
    } catch (e: any) {
      return c.json({ status: false, creator: CREATOR, msg: e.message }, 500);
    }
});

// 5. SCHEDULE
api.get('/schedule', async (c) => {
    try {
        const day = c.req.query('day') || 'sunday';
        const data: any = await fetchKurama('/schedule', { scheduled_day: day, need_json: true });
        const results = data.animes?.data?.map(mapAnimeData).filter(Boolean) || [];
        return c.json({ status: true, creator: CREATOR, data: results });
    } catch (e: any) {
        return c.json({ status: false, creator: CREATOR, msg: e.message }, 500);
    }
});

// Setup Route Group
app.route('/api/kuramanime', api);
app.get('/', (c) => c.redirect('/api/kuramanime'));

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`🚀 Server ready at http://localhost:${info.port}`);
});
