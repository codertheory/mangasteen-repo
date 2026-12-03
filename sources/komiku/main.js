/**
 * @name Komiku (Beta)
 * @version 1.0
 * @lang id
 * @iconUrl https://komiku.org/favicon.ico
 */

// Adapted from FanaCumik-API by MasFana (MIT).
//
// Komiku (Indonesian manga/manhwa/manhua). Listings and search come from the
// api.komiku.org HTML endpoints, details and chapters from komiku.org itself.
// The site offers no adult exclusion on listings, so options.hideAdult is not
// honoured server-side; cards only carry the theme (e.g. "Komedi") as a genre.

const BASE_URL = 'https://komiku.org';
const API_URL = 'https://api.komiku.org';

/** @type {function(string, Object=): Promise<{body: string, url: string, status: number}>} */
const httpGet = globalThis.httpGet;

const ksoupSelect = globalThis.ksoupSelect || function (html, selector) {
    return [];
};

function defaultHeaders() {
    return {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    };
}

function absolutize(href) {
    if (!href) return "";
    if (href.startsWith("http")) return href;
    if (href.startsWith("//")) return "https:" + href;
    if (href.startsWith("/")) return BASE_URL + href;
    return BASE_URL + "/" + href;
}

// Listing banners are 450x235 landscape; the card grid is portrait, so ask the
// thumbnail host for a portrait crop.
function portraitCover(src) {
    const url = absolutize(src);
    return url.replace(/resize=450,235/, 'resize=450,675');
}

// "27/11/2026" (dd/mm/yyyy) -> Unix ms as a numeric string; 0 when unparseable.
function parseDate(s) {
    const m = String(s || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return 0;
    const t = Date.UTC(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10));
    if (isNaN(t)) return 0;
    return t.toFixed(0);
}

function extractChapterNumber(name) {
    const m = String(name).match(/(\d+(?:\.\d+)?)\s*$/) || String(name).match(/\d+(?:\.\d+)?/);
    return m ? parseFloat(m[1] !== undefined ? m[1] : m[0]) : -1.0;
}

// One `.bge` block per manga: image anchor, `h3` title, theme next to the type.
function parseCards(html) {
    const results = [];
    const seen = {};
    for (const card of ksoupSelect(html, 'div.bge')) {
        const link = ksoupSelect(card.outerHtml, 'div.kan a')[0] || ksoupSelect(card.outerHtml, 'a')[0];
        const titleEl = ksoupSelect(card.outerHtml, 'h3')[0];
        const imgEl = ksoupSelect(card.outerHtml, 'img')[0];
        if (!link || !titleEl) continue;
        const url = absolutize(link.attr["href"]);
        const title = titleEl.text.replace(/\s+/g, ' ').trim();
        if (!url || !title || seen[url]) continue;
        seen[url] = true;

        const info = ksoupSelect(card.outerHtml, 'div.tpe1_inf')[0];
        const type = ksoupSelect(card.outerHtml, 'div.tpe1_inf b')[0];
        let theme = info ? info.text.replace(/\s+/g, ' ').trim() : '';
        if (type) theme = theme.replace(type.text.trim(), '').trim();
        const desc = ksoupSelect(card.outerHtml, 'p')[0];

        results.push({
            title: title,
            url: url,
            coverUrl: imgEl ? portraitCover(imgEl.attr["data-src"] || imgEl.attr["src"] || "") : "",
            status: "Unknown",
            description: desc ? desc.text.replace(/\s+/g, ' ').trim() : "",
            author: "",
            artist: "",
            genres: theme ? [theme] : []
        });
    }
    return results;
}

function listUrl(page, query) {
    const p = page > 1 ? page : 1;
    return API_URL + '/manga/' + (p > 1 ? 'page/' + p + '/' : '') + '?' + query;
}

async function getPopularManga(page, options) {
    try {
        const url = listUrl(page, 'orderby=meta_value_num&meta_key=_views');
        return parseCards((await httpGet(url, { headers: defaultHeaders() })).body);
    } catch (error) {
        console.log("Error fetching popular manga: " + error);
        return [];
    }
}

async function getLatestManga(page, options) {
    try {
        const url = listUrl(page, 'orderby=modified');
        return parseCards((await httpGet(url, { headers: defaultHeaders() })).body);
    } catch (error) {
        console.log("Error fetching latest manga: " + error);
        return [];
    }
}

async function searchManga(query, page, options) {
    try {
        const url = listUrl(page, 's=' + encodeURIComponent(query) + '&post_type=manga');
        return parseCards((await httpGet(url, { headers: defaultHeaders() })).body);
    } catch (error) {
        console.log("Search error: " + error);
        return [];
    }
}

function mangaUrl(url) {
    let u = String(url);
    if (!u.startsWith('http')) {
        u = BASE_URL + (u.startsWith('/manga/') ? u : '/manga/' + u.replace(/^\/+/, ''));
    }
    return u.endsWith('/') ? u : u + '/';
}

function parseChapters(html) {
    const chapters = [];
    const seen = {};
    for (const row of ksoupSelect(html, '#Daftar_Chapter tr')) {
        const a = ksoupSelect(row.outerHtml, 'a')[0];
        if (!a) continue;
        const href = a.attr["href"];
        if (!href || seen[href]) continue;
        seen[href] = true;
        const nameEl = ksoupSelect(row.outerHtml, 'span[itemprop="name"]')[0];
        const name = (nameEl ? nameEl.text : a.text).replace(/\s+/g, ' ').trim();
        const dateEl = ksoupSelect(row.outerHtml, 'td.tanggalseries')[0];
        const numMatch = href.match(/-chapter-(\d+(?:[.-]\d+)?)/i);
        chapters.push({
            name: name,
            url: absolutize(href),
            number: numMatch ? parseFloat(numMatch[1].replace('-', '.')) : extractChapterNumber(name),
            uploadDate: dateEl ? parseDate(dateEl.text) : 0
        });
    }
    return chapters;
}

async function getMangaDetails(url) {
    try {
        const html = (await httpGet(mangaUrl(url), { headers: defaultHeaders() })).body;

        const titleEl = ksoupSelect(html, '#Judul h1 span[itemprop="name"]')[0] || ksoupSelect(html, 'h1')[0];
        const title = titleEl ? titleEl.text.replace(/^Komik\s+/i, '').replace(/\s+/g, ' ').trim() : '';
        const coverEl = ksoupSelect(html, '#Informasi img')[0];
        const descEl = ksoupSelect(html, 'p.desc')[0];

        const genres = [];
        for (const g of ksoupSelect(html, 'table.inftable ul.genre span')) {
            const t = g.text.trim();
            if (t && genres.indexOf(t) === -1) genres.push(t);
        }

        let author = '';
        let status = 'Unknown';
        for (const tr of ksoupSelect(html, 'table.inftable tr')) {
            const cells = ksoupSelect(tr.outerHtml, 'td');
            if (cells.length < 2) continue;
            const label = cells[0].text.trim();
            const value = cells[cells.length - 1].text.replace(/\s+/g, ' ').trim();
            if (/^(Author|Penulis|Pengarang)/i.test(label)) author = value;
            else if (/^Status/i.test(label)) status = value || status;
        }

        const chapters = parseChapters(html);
        return {
            manga: {
                title: title,
                url: mangaUrl(url),
                coverUrl: coverEl ? absolutize(coverEl.attr["src"] || "") : "",
                status: status,
                description: descEl ? descEl.text.replace(/\s+/g, ' ').trim() : "",
                author: author,
                artist: author,
                genres: genres,
                lastUpdate: chapters.length > 0 ? chapters[0].uploadDate : 0
            },
            chapters: chapters
        };
    } catch (error) {
        console.log("Error getting manga details: " + error);
        return null;
    }
}

async function getChapterList(url) {
    try {
        const html = (await httpGet(mangaUrl(url), { headers: defaultHeaders() })).body;
        return parseChapters(html);
    } catch (error) {
        console.log("Error getting chapter list: " + error);
        return [];
    }
}

async function getPageList(url) {
    try {
        const html = (await httpGet(absolutize(url), { headers: defaultHeaders() })).body;
        const pages = [];
        for (const img of ksoupSelect(html, '#Baca_Komik img')) {
            const src = img.attr["data-src"] || img.attr["src"];
            if (!src) continue;
            const abs = absolutize(src);
            // Skip site chrome (opening banner, promos, gifs); real pages live on the img CDN.
            if (abs.indexOf('/asset/') !== -1 || abs.indexOf('komiku-promosi') !== -1 || /\.gif$/i.test(abs)) continue;
            if (pages.indexOf(abs) === -1) pages.push(abs);
        }
        return pages;
    } catch (error) {
        console.log("Error getting page list: " + error);
        return [];
    }
}
