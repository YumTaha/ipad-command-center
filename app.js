(function () {
    'use strict';
    var WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=39.1031&longitude=-84.5120&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=America%2FNew_York&timeformat=unixtime&forecast_days=5';
    var config = { mode: 'none', agendaUrl: '', agendaToken: '', embedUrl: '', dim: 'auto', viewDays: 3, imported: [], importedAt: 0, importedUntil: 0 };
    var weatherCache = null, agendaEvents = [], agendaFetched = 0, weatherBusy = false, agendaBusy = false, lastWeatherAttempt = 0, lastAgendaAttempt = 0, storageOK = true, formatter = null, settingsOpen = false, retryTimer = null, agendaRetryTimer = null, pendingImported = null, pendingImportedAt = 0, importGeneration = 0, lastWeatherDisplayDay = '', lastWeekDay = '', gridStart = 360, gridEnd = 1200, detailsOpen = false, detailsReturn = null, lastNextMinute = -1;
    function el(id) { return document.getElementById(id); }
    function txt(id, value) { el(id).textContent = value; }
    function read(key) { try { return JSON.parse(window.localStorage.getItem(key)); } catch (e) { storageFailure(); return null; } }
    function write(key, value) { try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { storageFailure(); return false; } }
    function storageFailure() { storageOK = false; txt('storageStatus', 'Storage unavailable · settings last this session'); }
    var saved = read('room.config.v1');
    if (saved && typeof saved === 'object') { config.mode = saved.mode || 'none'; config.agendaUrl = saved.agendaUrl || ''; config.agendaToken = saved.agendaToken || ''; config.embedUrl = saved.embedUrl || ''; config.dim = saved.dim || 'auto'; config.viewDays = saved.viewDays === 1 || saved.viewDays === 7 ? saved.viewDays : 3; config.imported = saved.imported instanceof Array ? saved.imported : []; config.importedAt = typeof saved.importedAt === 'number' ? saved.importedAt : 0; config.importedUntil = typeof saved.importedUntil === 'number' ? saved.importedUntil : 0; }
    function setupPayload(fragment) { var payload; if (typeof fragment !== 'string' || fragment.length > 4096 || fragment.indexOf('#setup=') !== 0) { return null; } try { payload = JSON.parse(decodeURIComponent(fragment.substr(7))); } catch (e) { return null; } if (!payload || payload.agendaUrl !== 'https://ipad-calendar.momayita.workers.dev/agenda' || typeof payload.agendaToken !== 'string' || !/^[a-fA-F0-9]{64}$/.test(payload.agendaToken)) { return null; } return { agendaUrl: payload.agendaUrl, agendaToken: payload.agendaToken }; }
    function bootstrapSetup() { var fragment = window.location.hash || '', payload, cleanUrl; if (!/^#setup(?:=|$)/.test(fragment)) { return; } cleanUrl = window.location.pathname + window.location.search; /* Remove the secret before parsing, storage or any data request. */ try { window.history.replaceState(null, '', cleanUrl); } catch (e) { try { window.location.replace(cleanUrl); } catch (ignored) { window.location.hash = ''; } return; } payload = setupPayload(fragment); fragment = ''; if (!payload) { return; } config.mode = 'json'; config.agendaUrl = payload.agendaUrl; config.agendaToken = payload.agendaToken; config.embedUrl = ''; config.imported = []; config.importedAt = 0; config.importedUntil = 0; write('room.config.v1', config); }
    bootstrapSetup();
    weatherCache = read('room.weather.v1');
    try { formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hour12: false }); if (!formatter.formatToParts) { formatter = null; } } catch (e) { formatter = null; }
    function easternParts(date) {
        var parts, out = {}, i, year, march, november, dst, shifted;
        if (formatter) { try { parts = formatter.formatToParts(date); for (i = 0; i < parts.length; i += 1) { out[parts[i].type] = parts[i].value; } return { year: +out.year, month: +out.month, day: +out.day, hour: +out.hour % 24, minute: +out.minute }; } catch (e) { formatter = null; } }
        year = date.getUTCFullYear(); march = new Date(Date.UTC(year, 2, 1)); november = new Date(Date.UTC(year, 10, 1));
        dst = date.getTime() >= Date.UTC(year, 2, 1 + (7 - march.getUTCDay()) % 7 + 7, 7) && date.getTime() < Date.UTC(year, 10, 1 + (7 - november.getUTCDay()) % 7, 6);
        shifted = new Date(date.getTime() + (dst ? -4 : -5) * 3600000);
        return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate(), hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes() };
    }
    var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    function pad(n) { return n < 10 ? '0' + n : String(n); }
    function timeLabel(date) { var p = easternParts(date); return (p.hour % 12 || 12) + ':' + pad(p.minute) + (p.hour < 12 ? ' AM' : ' PM'); }
    function dateKey(p) { return p.year + '-' + pad(p.month) + '-' + pad(p.day); }
    function tick() { var p = easternParts(new Date()), day = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(), dim = config.dim === 'on' || (config.dim === 'auto' && (p.hour >= 22 || p.hour < 7)); txt('date', DAYS[day] + ', ' + MONTHS[p.month - 1] + ' ' + p.day); el('clock').firstChild.nodeValue = (p.hour % 12 || 12) + ':' + pad(p.minute); txt('period', p.hour < 12 ? 'AM' : 'PM'); document.body.className = dim ? 'dimmed' : ''; txt('dimButton', 'Night dim: ' + (config.dim === 'auto' ? 'Auto' : config.dim === 'on' ? 'On' : 'Off')); txt('connectionStatus', navigator.onLine === false ? 'Offline · showing available data' : 'Display ready · Eastern time'); if (lastWeekDay !== dateKey(p)) { renderAgenda(); } updateWeekClock(p); if (lastNextMinute !== p.minute) { lastNextMinute = p.minute; renderNext(); } if (weatherCache) { if (lastWeatherDisplayDay !== dateKey(p)) { renderWeather(); } weatherAge(); } }
    function request(url, token, callback) { var xhr = new XMLHttpRequest(), done = false, timer; function finish(error, data) { if (done) { return; } done = true; window.clearTimeout(timer); callback(error, data); } xhr.open('GET', url, true); if (token) { xhr.setRequestHeader('Authorization', 'Bearer ' + token); } xhr.onreadystatechange = function () { if (xhr.readyState === 4) { if (xhr.status >= 200 && xhr.status < 300) { try { finish(null, JSON.parse(xhr.responseText)); } catch (e) { finish('Invalid JSON response'); } } else { finish('Connection failed (' + xhr.status + ')'); } } }; xhr.onerror = function () { finish('Network or CORS error'); }; timer = window.setTimeout(function () { finish('Request timed out'); xhr.abort(); }, 15000); try { xhr.send(); } catch (e) { finish('Request failed'); } }
    function weatherName(code) {
        if (code === 0) { return ['Clear sky', 'sun']; }
        if (code === 1 || code === 2) { return ['Partly cloudy', 'partly']; }
        if (code === 3) { return ['Overcast', 'cloud']; }
        if (code === 45 || code === 48) { return ['Fog', 'fog']; }
        if (code >= 51 && code <= 57) { return ['Drizzle', 'rain']; }
        if (code >= 61 && code <= 67) { return ['Rain', 'rain']; }
        if (code >= 71 && code <= 77) { return ['Snow', 'snow']; }
        if (code >= 80 && code <= 82) { return ['Rain showers', 'rain']; }
        if (code === 85 || code === 86) { return ['Snow showers', 'snow']; }
        if (code >= 95 && code <= 99) { return ['Thunderstorms', 'storm']; }
        return ['Weather unavailable', 'cloud'];
    }
    function weatherSVG(code) {
        var type = weatherName(code)[1], sun = '<circle cx="24" cy="24" r="9" fill="#f5c04a"/><g stroke="#f5c04a" stroke-width="3" stroke-linecap="round"><path d="M24 5v6M24 37v6M5 24h6M37 24h6M10.5 10.5l4 4M33.5 33.5l4 4M10.5 37.5l4-4M33.5 14.5l4-4"/></g>', cloud = '<path d="M14 34a8 8 0 0 1-1-15.9A11 11 0 0 1 34 15a9 9 0 0 1 1 19z" fill="#8f9bab"/>', markup;
        if (type === 'sun') { markup = sun; }
        else if (type === 'partly') { markup = '<circle cx="17" cy="16" r="8" fill="#f5c04a"/>' + cloud; }
        else if (type === 'rain') { markup = cloud + '<g stroke="#5aa0e0" stroke-width="3" stroke-linecap="round"><path d="M15 38l-2 6M25 38l-2 6M35 38l-2 6"/></g>'; }
        else if (type === 'snow') { markup = cloud + '<g fill="#cfe3fb"><circle cx="14" cy="40" r="2"/><circle cx="24" cy="44" r="2"/><circle cx="34" cy="40" r="2"/></g>'; }
        else if (type === 'storm') { markup = cloud + '<path d="M25 29l-8 12h7l-3 7 12-15h-8l4-4z" fill="#f5c04a"/>'; }
        else if (type === 'fog') { markup = cloud + '<g stroke="#aab4c2" stroke-width="2" stroke-linecap="round"><path d="M7 39h34M12 44h25"/></g>'; }
        else { markup = cloud; }
        // Only static trusted SVG is inserted; calendar/API text uses textContent.
        return '<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">' + markup + '</svg>';
    }
    function number(value) { return typeof value === 'number' && isFinite(value); }
    function validWeather(data) { var currentFields = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'weather_code', 'wind_speed_10m'], dailyFields = ['time', 'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max'], i, j, array; if (!data || !data.current || !data.daily || !number(data.utc_offset_seconds)) { return false; } for (i = 0; i < currentFields.length; i += 1) { if (!number(data.current[currentFields[i]])) { return false; } } if (!(data.daily.time instanceof Array) || data.daily.time.length < 5) { return false; } for (i = 0; i < dailyFields.length; i += 1) { array = data.daily[dailyFields[i]]; if (!(array instanceof Array) || array.length !== data.daily.time.length) { return false; } for (j = 0; j < array.length; j += 1) { if (!number(array[j])) { return false; } } } return true; }
    function forecastParts(epoch, offset) { var date = new Date((epoch + offset) * 1000); return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }; }
    function weatherAge() { var minutes = Math.max(0, Math.floor((Date.now() - weatherCache.fetched) / 60000)); txt('weatherUpdated', minutes < 1 ? 'Updated just now' : 'Updated ' + (minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' hr') + ' ago'); if (minutes >= 30) { txt('weatherStatus', 'Stale · last known'); el('weatherStatus').className = 'status warn'; } }
    function renderWeather() {
        var today = dateKey(easternParts(new Date())), data = weatherCache.data, c = data.current, d = data.daily, i, p, name, node, child, low, detail, sunText = '';
        lastWeatherDisplayDay = today; if (!c || !d) { return; }
        name = weatherName(c.weather_code); el('temperature').firstChild.nodeValue = Math.round(c.temperature_2m); el('weatherIcon').innerHTML = weatherSVG(c.weather_code); txt('condition', name[0] + ' · feels ' + Math.round(c.apparent_temperature) + '°');
        el('forecast').textContent = ''; detail = '';
        for (i = 0; i < d.time.length && i < 5; i += 1) {
            p = forecastParts(d.time[i], data.utc_offset_seconds); name = weatherName(d.weather_code[i]);
            if (dateKey(p) === today) {
                detail = 'High ' + Math.round(d.temperature_2m_max[i]) + '°';
                if (d.sunset instanceof Array && number(d.sunset[i])) { sunText = ' · sunset ' + timeLabel(new Date(d.sunset[i] * 1000)); }
                continue;
            }
            if (el('forecast').childNodes.length >= 4) { continue; }
            node = document.createElement('div'); node.className = 'forecast-day'; child = document.createElement('div'); child.className = 'forecast-label'; child.textContent = DAYS[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()].substr(0, 3); node.appendChild(child);
            child = document.createElement('div'); child.className = 'forecast-icon'; child.innerHTML = weatherSVG(d.weather_code[i]); child.title = name[0]; node.appendChild(child);
            child = document.createElement('div'); child.className = 'rain' + (d.precipitation_probability_max[i] >= 40 ? ' wet' : ''); child.textContent = d.precipitation_probability_max[i] + '%'; node.appendChild(child);
            child = document.createElement('div'); child.className = 'forecast-temp'; child.textContent = Math.round(d.temperature_2m_max[i]) + '° '; low = document.createElement('span'); low.className = 'forecast-low'; low.textContent = Math.round(d.temperature_2m_min[i]) + '°'; child.appendChild(low); node.appendChild(child);
            el('forecast').appendChild(node);
        }
        txt('weatherDetails', detail + sunText); fillDayWeather(); weatherAge();
    }
    function refreshWeather(force) { if (weatherBusy || (!force && Date.now() - lastWeatherAttempt < 60000)) { return; } lastWeatherAttempt = Date.now(); weatherBusy = true; request(WEATHER_URL, '', function (error, data) { weatherBusy = false; if (error || !validWeather(data)) { txt('weatherStatus', weatherCache ? 'Update failed · last known' : 'Weather unavailable'); el('weatherStatus').className = 'status warn'; if (!weatherCache) { txt('condition', 'Waiting for a weather connection'); } window.clearTimeout(retryTimer); retryTimer = window.setTimeout(function () { refreshWeather(true); }, 60000); return; } window.clearTimeout(retryTimer); weatherCache = { fetched: Date.now(), data: data }; write('room.weather.v1', weatherCache); txt('weatherStatus', 'Cincinnati, OH'); el('weatherStatus').className = 'status'; renderWeather(); }); }
    function validUrl(value, embed) { var a = document.createElement('a'); a.href = value; return /^https:\/\//i.test(value) && a.protocol === 'https:' && !a.username && !a.password && (!embed || (a.hostname === 'calendar.google.com' && a.pathname === '/calendar/embed')); }
    function timestamp(value) { var match, candidate, p; if (typeof value !== 'string') { return NaN; } if (/^\d{4}-\d{2}-\d{2}$/.test(value)) { match = value.split('-'); candidate = new Date(Date.UTC(+match[0], +match[1] - 1, +match[2], 5)); p = easternParts(candidate); return candidate.getTime() - (p.hour === 1 ? 3600000 : 0); } return /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN; }
    function validEvents(events) { var out = [], i, item, start, end; if (!(events instanceof Array)) { throw new Error('Expected an events array'); } for (i = 0; i < events.length; i += 1) { item = events[i]; start = item && timestamp(item.start); end = item && timestamp(item.end); if (!item || typeof item.title !== 'string' || !isFinite(start) || !isFinite(end) || end <= start || (item.allDay !== true && (/^\d{4}-\d{2}-\d{2}$/.test(item.start) || /^\d{4}-\d{2}-\d{2}$/.test(item.end)))) { throw new Error('Events need title, start and end with explicit ISO offsets or Z'); } out.push({ title: item.title, start: item.start, end: item.end, allDay: item.allDay === true }); } return out; }
    function fillDayWeather() {
        var nodes = document.querySelectorAll ? document.querySelectorAll('.day-weather') : [], data = weatherCache && weatherCache.data, d = data && data.daily, i, j, key, type, rain, hi;
        for (i = 0; i < nodes.length; i += 1) {
            key = nodes[i].getAttribute('data-day'); nodes[i].textContent = ''; nodes[i].className = 'day-weather';
            if (!d) { continue; }
            for (j = 0; j < d.time.length; j += 1) {
                if (dateKey(forecastParts(d.time[j], data.utc_offset_seconds)) !== key) { continue; }
                type = weatherName(d.weather_code[j])[1]; rain = d.precipitation_probability_max[j]; hi = Math.round(d.temperature_2m_max[j]) + '°';
                if (rain >= 40 && (type === 'rain' || type === 'snow' || type === 'storm')) { nodes[i].textContent = (type === 'snow' ? 'Snow ' : type === 'storm' ? 'Storms ' : 'Rain ') + hi; nodes[i].className = 'day-weather wet'; }
                else { nodes[i].textContent = hi + ' / ' + Math.round(d.temperature_2m_min[j]) + '°'; }
                nodes[i].title = weatherName(d.weather_code[j])[0] + ' · rain ' + rain + '%';
            }
        }
    }
    function duration(minutes) { var h = Math.floor(minutes / 60), m = minutes % 60; return h ? h + ' h' + (m ? ' ' + m + ' min' : '') : Math.max(1, m) + ' min'; }
    function renderNext() {
        var now = Date.now(), best = null, bestStart = 0, i, a, b, card = el('nextCard'), today = dateKey(easternParts(new Date(now))), day, label, minutes;
        if (config.mode !== 'embed' && !(config.mode === 'ics' && (!config.importedUntil || now >= config.importedUntil))) {
            for (i = 0; i < agendaEvents.length; i += 1) {
                if (agendaEvents[i].allDay) { continue; }
                a = timestamp(agendaEvents[i].start); b = timestamp(agendaEvents[i].end);
                if (!isFinite(a) || !isFinite(b) || b <= now || a > now + 7 * 86400000) { continue; }
                if (!best || a < bestStart) { best = agendaEvents[i]; bestStart = a; }
            }
        }
        if (!best) { card.style.display = 'none'; return; }
        a = bestStart; b = timestamp(best.end); day = dateKey(easternParts(new Date(a)));
        if (a <= now) { label = 'Now · ' + duration(Math.ceil((b - now) / 60000)) + ' left'; }
        else if (a - now < 12 * 3600000 || day === today) { minutes = Math.ceil((a - now) / 60000); label = 'Next · in ' + duration(minutes); }
        else { label = 'Next · ' + DAYS[new Date(Date.UTC(+day.substr(0, 4), +day.substr(5, 2) - 1, +day.substr(8, 2))).getUTCDay()]; }
        txt('nextLabel', label); txt('nextTitle', best.title); txt('nextTime', timeLabel(new Date(a)) + ' – ' + timeLabel(new Date(b))); card.style.display = '';
    }
    function weekNode(tag, className, text) { var node = document.createElement(tag); node.className = className; if (text != null) { node.textContent = text; } return node; }
    function dateLabel(ms) { var p = easternParts(new Date(ms)), day = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(); return DAYS[day] + ', ' + MONTHS[p.month - 1] + ' ' + p.day; }
    function easternOffset(ms) { var p = easternParts(new Date(ms)); return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000) / 60000); }
    function eventRange(event) {
        var a = timestamp(event.start), b = timestamp(event.end), startDay = dateLabel(a), endDay = dateLabel(event.allDay ? b - 1 : b), first, last, dst = easternOffset(a) !== easternOffset(b - 1);
        if (event.allDay) { return startDay + (endDay === startDay ? '' : ' – ' + endDay) + ' · All day'; }
        first = timeLabel(new Date(a)); last = timeLabel(new Date(b));
        if (dst) { first += easternOffset(a) === -240 ? ' EDT' : ' EST'; last += easternOffset(b) === -240 ? ' EDT' : ' EST'; }
        return startDay + ' · ' + first + ' – ' + (endDay === startDay ? '' : endDay + ' · ') + last;
    }
    function closeEventDetails() { var overlay = el('eventDetails'); detailsOpen = false; if (overlay) { overlay.style.display = 'none'; } if (detailsReturn && document.documentElement.contains(detailsReturn)) { detailsReturn.focus(); } else { el('settingsButton').focus(); } detailsReturn = null; }
    function showEventDetails(event) {
        var overlay = el('eventDetails'), panel, top, heading, close, time;
        if (el('eventDetailsList')) { el('eventDetailsList').parentNode.removeChild(el('eventDetailsList')); }
        if (!overlay) { overlay = weekNode('div', 'overlay'); overlay.id = 'eventDetails'; panel = weekNode('div', 'settings event-details-pane'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'eventDetailsTitle'); top = weekNode('div', 'section-title'); heading = weekNode('h2', ''); heading.id = 'eventDetailsTitle'; close = weekNode('button', '', 'Close'); close.type = 'button'; close.id = 'eventDetailsClose'; close.onclick = closeEventDetails; top.appendChild(heading); top.appendChild(close); panel.appendChild(top); time = weekNode('p', 'event-details-time'); time.id = 'eventDetailsTime'; panel.appendChild(time); overlay.appendChild(panel); document.body.appendChild(overlay); }
        if (!detailsOpen) { detailsReturn = document.activeElement; } detailsOpen = true; txt('eventDetailsTitle', event.title); txt('eventDetailsTime', eventRange(event)); overlay.style.display = 'block'; el('eventDetailsClose').focus();
    }
    function eventClick(event) { return function () { showEventDetails(event); }; }
    function allDayClick(day, items) { return function () { var list, button, i; showEventDetails(items[0].event); txt('eventDetailsTitle', day + ' · All-day events'); txt('eventDetailsTime', items.length + ' events. Select one for full details.'); list = weekNode('div', 'event-details-list'); list.id = 'eventDetailsList'; for (i = 0; i < items.length; i += 1) { button = weekNode('button', 'event-list-item', items[i].event.title + ' · ' + eventRange(items[i].event)); button.type = 'button'; button.onclick = eventClick(items[i].event); list.appendChild(button); } el('eventDetailsTime').parentNode.appendChild(list); }; }
    // Wrap the title inside the block's real height: up to 3 lines, then an ellipsis.
    // When the time no longer fits under the title, it joins the title instead.
    function fitTitle(block, title, time, start) {
        var style = window.getComputedStyle(block), lineHeight = parseFloat(window.getComputedStyle(title).lineHeight) || 17, room = block.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom), timeHeight = time.offsetHeight, lines;
        if (room >= 2 * lineHeight + timeHeight) { lines = Math.min(3, Math.floor((room - timeHeight) / lineHeight)); }
        else { lines = Math.max(1, Math.min(3, Math.floor(room / lineHeight))); time.style.display = 'none'; title.textContent += ' · ' + start; block.className += ' no-time'; }
        title.style.webkitLineClamp = lines; title.style.maxHeight = lines * lineHeight + 'px';
    }
    function updateWeekClock(p) { var line = el('weekNowLine'), minute = p.hour * 60 + p.minute; if (line) { line.style.display = minute >= gridStart && minute < gridEnd ? '' : 'none'; line.style.top = ((minute - gridStart) / (gridEnd - gridStart) * 100) + '%'; line.setAttribute('aria-label', 'Current time ' + timeLabel(new Date())); } }
    function renderAgenda() {
        var now = Date.now(), model, headers, gutter, days, allDays, grid, hours, columns, column, heading, label, cell, chip, row, block, title, time, line, note, rows, i, j, h, height, month, lastDate, fullLabel, range, span;
        if (config.mode === 'embed') { return; }
        if (config.mode === 'demo') { agendaEvents = sampleEvents(); }
        model = RoomWeek.build(config.mode === 'ics' && (!config.importedUntil || now >= config.importedUntil) ? [] : agendaEvents, now, easternParts, timestamp, config.viewDays); lastWeekDay = dateKey(easternParts(new Date(now))); range = RoomWeek.hours(model.days); gridStart = range.start; gridEnd = range.end; span = gridEnd - gridStart;
        if (config.mode === 'ics') { snapshotStatus(); }
        el('agenda').className = 'agenda view-' + config.viewDays; el('agenda').textContent = ''; headers = weekNode('div', 'week-headers'); headers.id = 'weekHeaders'; gutter = weekNode('div', 'week-gutter'); headers.appendChild(gutter); days = weekNode('div', 'week-header-days'); headers.appendChild(days);
        allDays = weekNode('div', 'all-day-row'); allDays.id = 'allDayEvents'; allDays.appendChild(weekNode('div', 'week-gutter', 'ALL DAY')); allDays.appendChild(weekNode('div', 'all-day-days'));
        grid = weekNode('div', 'week-grid'); grid.id = 'weekGrid'; hours = weekNode('div', 'week-hours'); columns = weekNode('div', 'week-days'); grid.appendChild(hours); grid.appendChild(columns);
        for (h = gridStart / 60; h <= gridEnd / 60; h += 1) { label = weekNode('div', 'hour-label' + (h === gridEnd / 60 ? ' last-hour' : ''), (h % 12 || 12) + (h % 24 < 12 ? ' AM' : ' PM')); label.style.top = ((h * 60 - gridStart) / span * 100) + '%'; hours.appendChild(label); }
        el('agenda').appendChild(headers); el('agenda').appendChild(allDays); el('agenda').appendChild(grid);
        note = weekNode('div', 'calendar-note'); note.id = 'calendarNote';
        if (config.mode === 'json') { note.textContent = agendaFetched ? "Past events aren't included in this feed. Tap an event for details." : 'Calendar connection pending. Check Settings and connection status.'; }
        else if (config.mode === 'demo') { note.textContent = 'Sample events · Tap an event for details. No real calendar data.'; }
        else if (config.mode === 'ics') { note.textContent = !config.importedUntil || now >= config.importedUntil ? 'Snapshot expired or age unknown. Import again in Settings.' : 'Local snapshot · Import again for changes. Tap an event for details.'; }
        else { note.textContent = 'No calendar connected. Open Settings to connect or import a calendar.'; }
        el('agenda').appendChild(note);
        for (i = 0; i < model.days.length; i += 1) {
            row = model.days[i]; heading = weekNode('div', 'week-day-heading' + (row.today ? ' today' : '')); heading.appendChild(weekNode('span', 'day-number', row.date.getUTCDate())); heading.appendChild(weekNode('span', 'day-name', DAYS[row.date.getUTCDay()].substr(0, 3))); cell = weekNode('span', 'day-weather'); cell.setAttribute('data-day', row.key); heading.appendChild(cell); days.appendChild(heading);
            cell = weekNode('div', 'all-day-cell' + (row.today ? ' today' : '')); allDays.lastChild.appendChild(cell);
            for (j = 0; j < row.allDay.length && j < 2; j += 1) { chip = weekNode('button', 'all-day-event ' + row.allDay[j].color, (row.allDay[j].continuationBefore ? '‹ ' : '') + row.allDay[j].event.title + (row.allDay[j].continuationAfter ? ' ›' : '')); chip.type = 'button'; chip.title = row.allDay[j].event.title + ' · ' + eventRange(row.allDay[j].event); chip.setAttribute('aria-label', chip.title); chip.onclick = eventClick(row.allDay[j].event); cell.appendChild(chip); }
            if (row.allDay.length > 2) { chip = weekNode('button', 'all-day-event all-day-more', '+' + (row.allDay.length - 2) + ' more'); chip.type = 'button'; chip.setAttribute('aria-label', 'Show all ' + row.allDay.length + ' all-day events for ' + DAYS[row.date.getUTCDay()]); chip.onclick = allDayClick(dateLabel(row.start), row.allDay); cell.appendChild(chip); }
        }
        if (!allDays.lastChild.getElementsByTagName('button').length) { allDays.style.display = 'none'; }
        height = grid.clientHeight || 480;
        for (i = 0; i < model.days.length; i += 1) {
            row = model.days[i];
            column = weekNode('div', 'day-column' + (row.today ? ' today' : '')); column.setAttribute('aria-label', DAYS[row.date.getUTCDay()] + ' ' + row.key); columns.appendChild(column); column = column.appendChild(weekNode('div', 'day-inner'));
            for (h = gridStart / 60; h <= gridEnd / 60; h += 1) { line = weekNode('div', 'hour-rule'); line.style.top = ((h * 60 - gridStart) / span * 100) + '%'; column.appendChild(line); }
            rows = RoomWeek.lanes(row.timed, (config.viewDays < 7 ? 34 : 18) / height * span, gridStart, gridEnd);
            for (j = 0; j < rows.length; j += 1) {
                fullLabel = rows[j].item.event.title + ' · ' + eventRange(rows[j].item.event);
                block = weekNode('button', 'week-event ' + rows[j].item.color); block.type = 'button'; block.title = fullLabel; block.setAttribute('aria-label', fullLabel); block.onclick = eventClick(rows[j].item.event); block.style.top = ((rows[j].top - gridStart) / span * 100) + '%'; block.style.height = ((rows[j].bottom - rows[j].top) / span * 100) + '%'; block.style.left = (rows[j].lane / rows[j].laneCount * 100) + '%'; block.style.width = (100 / rows[j].laneCount) + '%'; title = weekNode('span', 'week-event-title', rows[j].item.event.title); block.appendChild(title); time = weekNode('span', 'week-event-time', (rows[j].item.continuationBefore ? '‹ ' : '') + timeLabel(new Date(rows[j].item.startMs)) + (rows[j].item.continuationAfter ? ' ›' : '')); block.appendChild(time); column.appendChild(block); fitTitle(block, title, time, timeLabel(new Date(rows[j].item.startMs)).replace(':00', ''));
            }
            if (row.today) { line = weekNode('div', 'now-line'); line.id = 'weekNowLine'; line.appendChild(weekNode('span', 'now-dot')); column.appendChild(line); }
        }
        month = MONTHS[model.startDate.getUTCMonth()]; lastDate = model.days[model.days.length - 1].date;
        if (el('weekLabel')) { txt('weekLabel', month + ' ' + model.startDate.getUTCDate() + (model.days.length === 1 ? '' : '–' + (lastDate.getUTCMonth() === model.startDate.getUTCMonth() ? '' : MONTHS[lastDate.getUTCMonth()] + ' ') + lastDate.getUTCDate()) + ', ' + lastDate.getUTCFullYear()); }
        updateWeekClock(easternParts(new Date(now))); fillDayWeather(); renderNext();
    }
    function snapshotStatus() { var now = Date.now(), age = Math.max(0, Math.floor((now - config.importedAt) / 86400000)); if (!config.importedAt || !config.importedUntil || now + 7 * 86400000 >= config.importedUntil) { txt('agendaStatus', 'Snapshot · refresh required'); el('agendaStatus').className = 'status warn'; } else { txt('agendaStatus', 'Snapshot · ' + (age ? age + ' days old' : 'imported today')); el('agendaStatus').className = 'status'; } }
    function refreshAgenda(force) { if (config.mode !== 'json' || !config.agendaUrl || agendaBusy || (!force && Date.now() - lastAgendaAttempt < 60000)) { return; } if (!validUrl(config.agendaUrl, false)) { txt('agendaStatus', 'Invalid HTTPS endpoint'); return; } lastAgendaAttempt = Date.now(); agendaBusy = true; var requestedUrl = config.agendaUrl, requestedToken = config.agendaToken; request(requestedUrl, requestedToken, function (error, data) { agendaBusy = false; if (config.mode !== 'json' || requestedUrl !== config.agendaUrl || requestedToken !== config.agendaToken) { refreshAgenda(true); return; } try { if (error) { throw new Error(error); } agendaEvents = validEvents(data.events); agendaFetched = Date.now(); txt('agendaStatus', (config.viewDays === 7 ? 'Week' : config.viewDays + ' day' + (config.viewDays === 1 ? '' : 's')) + ' · live'); el('agendaStatus').className = 'status'; renderAgenda(); window.clearTimeout(agendaRetryTimer); } catch (e) { txt('agendaStatus', agendaFetched ? 'Update failed · last known' : 'Calendar unavailable'); el('agendaStatus').className = 'status warn'; if (!agendaFetched) { renderAgenda(); txt('calendarNote', 'Could not connect. Check endpoint, token and CORS in Settings.'); } window.clearTimeout(agendaRetryTimer); agendaRetryTimer = window.setTimeout(function () { refreshAgenda(true); }, 60000); } }); }
    function sampleEvents() {
        var p = easternParts(new Date()), date = new Date(Date.UTC(p.year, p.month - 1, p.day)), sunday = date.getTime() - date.getUTCDay() * 86400000, out = [], schedule = [[0,13,0,14,0,'Study session'],[1,10,0,11,30,'Class'],[1,10,45,12,0,'Office hours'],[2,21,0,22,0,'Evening study'],[3,9,0,10,30,'Lab'],[4,11,0,12,0,'Project work'],[5,7,0,8,30,'Morning walk']], i;
        function civil(day, hour, minute) { var d = new Date(sunday + day * 86400000), ms = timestamp(dateKey({year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()})) + (hour * 60 + minute) * 60000, shifted = easternParts(new Date(ms)); return new Date(ms + ((hour - shifted.hour) * 60 + minute - shifted.minute) * 60000).toISOString(); }
        for (i = 0; i < schedule.length; i += 1) { out.push({title:'Sample · ' + schedule[i][5],start:civil(schedule[i][0],schedule[i][1],schedule[i][2]),end:civil(schedule[i][0],schedule[i][3],schedule[i][4]),allDay:false}); }
        out.push({title:'Sample · Weekend plan',start:civil(6,0,0),end:civil(7,0,0),allDay:true}); return out;
    }
    function applyCalendar() {
        window.clearTimeout(agendaRetryTimer); agendaEvents = []; agendaFetched = 0; el('calendarFrame').style.display = 'none'; el('calendarFrame').removeAttribute('src'); el('agenda').style.display = ''; el('agendaStatus').className = 'status';
        if (config.mode === 'embed' && validUrl(config.embedUrl, true)) { var url = config.embedUrl.replace(/([?&])mode=[^&]*/g, '$1').replace(/[?&]$/, ''); el('calendarFrame').src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'mode=AGENDA&ctz=America%2FNew_York'; el('calendarFrame').style.display = 'block'; el('agenda').style.display = 'none'; txt('agendaStatus', 'Google embed · may need sign-in'); }
        else if (config.mode === 'json') { txt('agendaStatus', config.agendaUrl ? 'Connecting' : 'Connect UC Outlook'); renderAgenda(); refreshAgenda(true); }
        else if (config.mode === 'ics') { agendaEvents = config.imported; txt('agendaStatus', 'Imported snapshot'); renderAgenda(); }
        else if (config.mode === 'demo') { agendaEvents = sampleEvents(); txt('agendaStatus', 'Demo · sample events'); renderAgenda(); }
        else { txt('agendaStatus', 'Connect UC Outlook'); renderAgenda(); }
    }
    function fields() { var mode = el('calendarMode').value; el('jsonFields').style.display = mode === 'json' ? 'block' : 'none'; el('embedFields').style.display = mode === 'embed' ? 'block' : 'none'; el('icsFields').style.display = mode === 'ics' ? 'block' : 'none'; }
    function openSettings() { if (detailsOpen) { closeEventDetails(); } settingsOpen = true; pendingImported = null; importGeneration += 1; el('icsFile').value = ''; el('calendarView').value = String(config.viewDays); el('calendarMode').value = config.mode === 'none' ? 'ics' : config.mode; el('agendaUrl').value = config.agendaUrl; el('agendaToken').value = config.agendaToken; el('embedUrl').value = config.embedUrl; txt('settingsMessage', ''); fields(); el('settingsOverlay').style.display = 'block'; el('closeSettings').focus(); }
    function closeSettings() { settingsOpen = false; pendingImported = null; importGeneration += 1; el('settingsOverlay').style.display = 'none'; el('settingsButton').focus(); }
    function saveSettings() { var mode = el('calendarMode').value, url = el('agendaUrl').value.replace(/^\s+|\s+$/g, ''), embed = el('embedUrl').value.replace(/^\s+|\s+$/g, ''); if (mode === 'json' && !validUrl(url, false)) { txt('settingsMessage', 'Enter a valid HTTPS private agenda URL.'); return; } if (mode === 'embed' && !validUrl(embed, true)) { txt('settingsMessage', 'Use an HTTPS calendar.google.com/calendar/embed URL, not iframe HTML.'); return; } if (mode === 'ics' && pendingImported === null && config.mode !== 'ics' && !config.imported.length) { txt('settingsMessage', 'Import a supported ICS file first.'); return; } if (mode === 'ics' && pendingImported) { config.imported = pendingImported; config.importedAt = pendingImportedAt; config.importedUntil = pendingImportedAt + 30 * 86400000; } config.viewDays = el('calendarView').value === '1' ? 1 : el('calendarView').value === '7' ? 7 : 3; config.mode = mode; config.agendaUrl = mode === 'json' ? url : ''; config.agendaToken = mode === 'json' ? el('agendaToken').value : ''; config.embedUrl = mode === 'embed' ? embed : ''; if (mode !== 'ics') { config.imported = []; config.importedAt = 0; config.importedUntil = 0; } write('room.config.v1', config); applyCalendar(); closeSettings(); }
    function parseICS(text) { return validEvents(roomImportICS(text, new Date(), function (ms) { return dateKey(easternParts(new Date(ms))); })); }
    el('settingsButton').onclick = openSettings; el('closeSettings').onclick = closeSettings; el('calendarMode').onchange = fields; el('saveSettings').onclick = saveSettings; el('dimButton').onclick = function () { config.dim = config.dim === 'auto' ? 'on' : config.dim === 'on' ? 'off' : 'auto'; write('room.config.v1', config); tick(); }; el('refreshButton').onclick = function () { refreshWeather(true); refreshAgenda(true); txt('settingsMessage', 'Refresh requested.'); }; el('clearSettings').onclick = function () { config.mode = 'none'; config.agendaUrl = ''; config.agendaToken = ''; config.embedUrl = ''; config.imported = []; config.importedAt = 0; config.importedUntil = 0; write('room.config.v1', config); applyCalendar(); closeSettings(); };
    el('icsFile').onchange = function () { pendingImported = null; pendingImportedAt = 0; importGeneration += 1; var file = this.files && this.files[0]; if (!file) { return; } if (file.size > 2 * 1024 * 1024) { txt('settingsMessage', 'File is too large. Use a display-only calendar under 2 MB.'); return; } var reader = new FileReader(), generation = ++importGeneration; reader.onload = function () { if (!settingsOpen || generation !== importGeneration) { return; } try { var events = parseICS(String(reader.result)); pendingImported = events; pendingImportedAt = Date.now(); txt('settingsMessage', events.length + ' events ready. Save settings to use this snapshot.'); } catch (e) { txt('settingsMessage', e.message); } }; reader.onerror = function () { txt('settingsMessage', 'Could not read the file.'); }; reader.readAsText(file); };
    document.onkeydown = function (event) { event = event || window.event; if (detailsOpen) { if (event.keyCode === 27) { closeEventDetails(); } if (event.keyCode === 9) { var detailButtons = el('eventDetails').querySelectorAll('button'), firstDetail = detailButtons[0], lastDetail = detailButtons[detailButtons.length - 1]; if (event.shiftKey && document.activeElement === firstDetail) { lastDetail.focus(); event.preventDefault(); } else if (!event.shiftKey && document.activeElement === lastDetail) { firstDetail.focus(); event.preventDefault(); } } return; } if (settingsOpen && event.keyCode === 27) { closeSettings(); } if (settingsOpen && event.keyCode === 9) { var items = el('settingsOverlay').querySelectorAll('button, input, select'), visible = [], i; for (i = 0; i < items.length; i += 1) { if (items[i].offsetWidth || items[i].offsetHeight) { visible.push(items[i]); } } if (event.shiftKey && document.activeElement === visible[0]) { visible[visible.length - 1].focus(); event.preventDefault(); } else if (!event.shiftKey && document.activeElement === visible[visible.length - 1]) { visible[0].focus(); event.preventDefault(); } } };
    function resume() { tick(); refreshWeather(false); refreshAgenda(false); renderAgenda(); }
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { resume(); } }); window.addEventListener('online', resume); window.addEventListener('offline', tick); window.addEventListener('pageshow', resume);
    if (weatherCache && number(weatherCache.fetched) && validWeather(weatherCache.data)) { try { renderWeather(); } catch (e) { weatherCache = null; } }
    if (weatherCache && (!number(weatherCache.fetched) || !validWeather(weatherCache.data))) { weatherCache = null; }
    tick(); applyCalendar(); refreshWeather(true); window.setInterval(tick, 1000); window.setInterval(function () { refreshWeather(true); refreshAgenda(true); }, 15 * 60000); window.setInterval(function () { renderAgenda(); if (config.mode === 'json' && agendaFetched && Date.now() - agendaFetched >= 30 * 60000) { txt('agendaStatus', 'Stale · last known'); el('agendaStatus').className = 'status warn'; } }, 60000);
}());



