/**
 * @name Mgeko (Beta)
 * @version 1.0
 * @lang en
 * @iconUrl https://www.mgeko.cc/favicon.ico
 */

// Adapted from FanaCumik-API by MasFana (MIT).
//
// Mgeko (English manga/manhwa/manhua). Listings and search come from the
// /browse-comics/data/ JSON endpoint, whose `results_html` holds server-rendered
// cards. Details come from /manga/<slug>/, the full chapter list from
// /manga/<slug>/all-chapters/ (the info page stops at 50 rows), and pages from
// the /reader/ page (`img.mgr-page`, minus the trailing credits banner).
//
// Listing cards show no tags, so listings carry no genres. Adult exclusion is
// server-side only: options.hideAdult adds exclude_genres=Mature to the request.

const BASE_URL = 'https://www.mgeko.cc';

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

function clean(s) {
    return String(s || '').replace(/[\s ]+/g, ' ').trim();
}

// Path with a single trailing slash (the site 301s a path without it).
function withSlash(url) {
    const u = absolutize(String(url).split('?')[0]);
    return u.endsWith('/') ? u : u + '/';
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

// Django-style "Dec. 2, 2026, 2:06 p.m." / "Feb. 12, 2026, 9 p.m." / "noon" / "midnight"
// -> Unix ms as a numeric string (UTC; the site shows no zone). 0 when unparseable.
function parseDate(s) {
    const m = clean(s).match(/^([A-Za-z]+)\.? (\d{1,2}), (\d{4})(?:, (.+))?$/);
    if (!m) return 0;
    const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (month === undefined) return 0;
    let hour = 0, minute = 0;
    const time = (m[4] || '').toLowerCase().replace(/\./g, '');
    if (time === 'noon') hour = 12;
    else if (time && time !== 'midnight') {
        const t = time.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
        if (t) {
            hour = parseInt(t[1], 10) % 12 + (t[3] === 'pm' ? 12 : 0);
            minute = t[2] ? parseInt(t[2], 10) : 0;
        }
    }
    const ts = Date.UTC(parseInt(m[3], 10), month, parseInt(m[2], 10), hour, minute);
    return isNaN(ts) ? 0 : ts.toFixed(0);
}

// Cards: <article class="comic-card"> with a /manga/ link, h3 title and cover img.
function parseCards(html) {
    const results = [];
    const seen = {};
    for (const card of ksoupSelect(html, 'article.comic-card')) {
        const linkEl = ksoupSelect(card.outerHtml, 'a[href*="/manga/"]')[0];
        const imgEl = ksoupSelect(card.outerHtml, 'img')[0];
        const titleEl = ksoupSelect(card.outerHtml, 'h3')[0];
        if (!linkEl) continue;
        const title = clean(titleEl ? titleEl.text : '') || clean(imgEl ? imgEl.attr["alt"] : '');
        const url = withSlash(linkEl.attr["href"]);
        if (!title || seen[url]) continue;
        seen[url] = true;
        const desc = ksoupSelect(card.outerHtml, 'p.comic-card__description')[0];
        results.push({
            title: title,
            url: url,
            coverUrl: imgEl ? absolutize(imgEl.attr["src"] || imgEl.attr["data-src"] || "") : "",
            status: "Unknown",
            description: desc ? clean(desc.text) : "",
            author: "",
            artist: "",
            genres: []
        });
    }
    return results;
}

// The Spicy Filter maps to the site's genre exclusion; "Mature" is its only adult tag.
function browseUrl(params, options) {
    let url = BASE_URL + '/browse-comics/data/?' + params;
    if (options && options.hideAdult) url += '&exclude_genres=Mature';
    return url;
}

async function browse(params, options) {
    const body = (await httpGet(browseUrl(params, options), { headers: defaultHeaders() })).body;
    const data = JSON.parse(body);
    return parseCards(data.results_html || '');
}

async function getPopularManga(page, options) {
    try {
        return await browse('sort=popular_all_time&page=' + (page > 1 ? Math.floor(page) : 1), options);
    } catch (error) {
        console.log("Error fetching popular manga: " + error);
        return [];
    }
}

async function getLatestManga(page, options) {
    try {
        return await browse('sort=latest&page=' + (page > 1 ? Math.floor(page) : 1), options);
    } catch (error) {
        console.log("Error fetching latest manga: " + error);
        return [];
    }
}

async function searchManga(query, page, options) {
    try {
        return await browse('q=' + encodeURIComponent(query) + '&page=' + (page > 1 ? Math.floor(page) : 1), options);
    } catch (error) {
        console.log("Search error: " + error);
        return [];
    }
}

// Rows carry data-orderno; chapter number is in the link ("-chapter-76-eng-li",
// "-chapter-10-5-eng-li" for 10.5, "-chapter-0-spoiler-eng-li").
function parseChapters(html) {
    const chapters = [];
    const seen = {};
    for (const li of ksoupSelect(html, 'li[data-orderno]')) {
        const a = ksoupSelect(li.outerHtml, 'a[href*="/reader/"]')[0];
        if (!a) continue;
        const href = a.attr["href"];
        if (!href || seen[href]) continue;
        seen[href] = true;
        const m = href.match(/-chapter-(\d+)(?:-(\d+))?-(?:eng|spoiler|raw)/i) || href.match(/-chapter-(\d+)/i);
        if (!m) continue;
        const number = parseFloat(m[1] + (m[2] ? '.' + m[2] : ''));
        const timeEl = ksoupSelect(li.outerHtml, 'time')[0];
        chapters.push({
            name: 'Chapter ' + number,
            url: absolutize(href),
            number: number,
            uploadDate: timeEl ? parseDate(timeEl.attr["datetime"]) : 0
        });
    }
    chapters.sort((a, b) => b.number - a.number);
    return chapters;
}

// A chapter URL has no series in it; the reader slug gives it back.
function seriesUrl(url) {
    const u = withSlash(url);
    const m = u.match(/\/reader\/[^/]+\/(.+?)-chapter-\d/i);
    return m ? BASE_URL + '/manga/' + m[1] + '/' : u;
}

async function fetchChapters(url, infoHtml) {
    try {
        const html = (await httpGet(seriesUrl(url) + 'all-chapters/', { headers: defaultHeaders() })).body;
        const chapters = parseChapters(html);
        if (chapters.length > 0) return chapters;
    } catch (error) {
        console.log("all-chapters failed, using info page list: " + error);
    }
    return infoHtml ? parseChapters(infoHtml) : [];
}

async function getMangaDetails(url) {
    try {
        const series = seriesUrl(url);
        const html = (await httpGet(series, { headers: defaultHeaders() })).body;

        const titleEl = ksoupSelect(html, 'h1[itemprop="name"]')[0];
        const coverEl = ksoupSelect(html, 'figure.cover img')[0];

        const authors = [];
        for (const a of ksoupSelect(html, '.author span[itemprop="author"]')) {
            const name = clean(a.text);
            if (name && !/^updating$/i.test(name) && authors.indexOf(name) === -1) authors.push(name);
        }

        const genres = [];
        for (const g of ksoupSelect(html, '.categories a.property-item')) {
            const name = clean(g.text);
            if (name && genres.indexOf(name) === -1) genres.push(name);
        }

        let status = 'Unknown';
        const at = html.search(/Status\s*<\/small>/i);
        if (at >= 0) {
            const before = html.slice(0, at);
            const strong = before.slice(before.lastIndexOf('<strong'));
            const text = clean(strong.replace(/<[^>]*>/g, ''));
            if (text) status = text;
        }

        // The synopsis starts with site boilerplate that ends at "The Summary is".
        const descEl = ksoupSelect(html, 'p.description')[0];
        const shown = descEl ? clean(descEl.text) : '';
        const cut = shown.search(/The Summary is/i);
        const description = cut < 0 ? shown : shown.slice(cut + 'The Summary is'.length).trim();

        const chapters = await fetchChapters(series, html);
        return {
            manga: {
                title: clean(titleEl ? titleEl.text : ''),
                url: series,
                coverUrl: coverEl ? absolutize(coverEl.attr["data-src"] || coverEl.attr["src"] || "") : "",
                status: status,
                description: description,
                author: authors.join(', '),
                artist: authors.join(', '),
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
        return await fetchChapters(url, null);
    } catch (error) {
        console.log("Error getting chapter list: " + error);
        return [];
    }
}

async function getPageList(url) {
    try {
        const html = (await httpGet(withSlash(url), { headers: defaultHeaders() })).body;
        const pages = [];
        for (const img of ksoupSelect(html, 'img.mgr-page')) {
            const src = absolutize(img.attr["src"] || img.attr["data-src"] || "");
            // The last image is a site credits banner.
            if (!src || /credits/i.test(src) || pages.indexOf(src) !== -1) continue;
            pages.push(src);
        }
        return pages;
    } catch (error) {
        console.log("Error getting page list: " + error);
        return [];
    }
}
