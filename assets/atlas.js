'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const chinese = document.documentElement.lang === 'zh-CN';
  const t = (english, simplifiedChinese) => chinese ? simplifiedChinese : english;
  const data = globalThis.DIVVY_DATA;
  const geography = globalThis.DIVVY_GEOGRAPHY;
  if (!data?.stations?.length || !geography) {
    $('load-status').textContent = t('The atlas data or basemap could not be loaded. Keep the assets folder next to index.html.', '无法加载站点数据或底图。请将 assets 文件夹与页面文件放在同一目录。');
    $('example').disabled = true;
    return;
  }

  const model = FlowModel;
  const { meta, stations } = data;
  const stationLookup = new Map(stations.map(station => [station.id, station]));
  const example = stationLookup.get('TA1305000006') || stations[0];
  const dayLabels = [t('Mon–Fri', '周一至周五'), t('Sat–Sun', '周六至周日')];
  const locale = t('en-US', 'zh-CN');
  const numberFormat = new Intl.NumberFormat(locale);
  const signedFormat = new Intl.NumberFormat(locale, { signDisplay: 'exceptZero', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fixed = number => {
    if (number !== 0 && Math.abs(number) < 0.05) return `${number > 0 ? '+' : '−'}${Math.abs(number).toFixed(3)}`;
    return signedFormat.format(number === 0 ? 0 : number).replace('-', '−');
  };
  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const count = value => numberFormat.format(value);
  const headerCells = (...columns) => columns.map(([english, zh]) => `<th scope="col">${t(english, zh)}</th>`).join('');
  const signClass = value => value > 0 ? 'text-in' : value < 0 ? 'text-out' : '';
  const flow = value => `<span class="${signClass(value)}">${fixed(value)}</span>`;
  const palette = { incoming: '#246698', outgoing: '#a85837', neutral: '#849398', pale: '#e1e7e5', line: '#235b80', gray: '#758087' };

  const initialState = { station: example, day: 0, window: model.morning, vehicle: 'classic', extent: 'core', metric: 'net', rank: 'reversal', shift: 0, minimum: 10, amplitude: 0, focus: false, neighbor: null };
  const state = { ...initialState };
  const coreBounds = [-87.716, 41.842, -87.562, 41.956];
  const mapped = stations.filter(station => station.lat !== null && station.lon !== null);
  const fullBounds = [Math.min(...mapped.map(station => station.lon)) - 0.022,
    Math.min(...mapped.map(station => station.lat)) - 0.02,
    Math.max(...mapped.map(station => station.lon)) + 0.022,
    Math.max(...mapped.map(station => station.lat)) + 0.02];
  let selectedCounts;
  let brush = null;
  let cohort = [];
  const phaseCache = new Map();

  function phaseRows(vehicle, shift) {
    const key = `${vehicle}:${shift}`;
    if (!phaseCache.has(key)) {
      phaseCache.set(key, stations.map(station => ({ station,
        phase: model.stationPhase(model.combineCounts(station.counts.map(series => series[0]), vehicle), meta.days, shift),
      })));
    }
    return phaseCache.get(key);
  }

  function countReversals(rows, amplitude) {
    return dayLabels.map((_, day) => rows.filter(({ phase }) => model.reversal(phase[day].am, phase[day].pm, amplitude) !== null).length);
  }

  function countsFor(station, week = 0) {
    return model.combineCounts([station.counts[0][week], station.counts[1][week]], state.vehicle);
  }

  function setPressed(group, attribute, value) {
    for (const button of $(group).querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset[attribute] === String(value)));
    }
  }

  function renderControls() {
    setPressed('day-group', 'day', state.day);
    const window = state.window.join(',');
    const [am, pm] = model.phaseWindows(state.shift).map(span => span.join(','));
    setPressed('window-group', 'window', window === am ? '7,10' : window === pm ? '16,19' : window === '0,24' ? window : 'custom');
    setPressed('map-tools', 'extent', state.extent);
    setPressed('rank-modes', 'rank', state.rank);
    $('vehicle').value = state.vehicle;
    $('minimum').value = state.minimum;
    $('focus-reversals').setAttribute('aria-pressed', String(state.focus));
    $('map-metric').value = state.metric;
    $('shift').value = state.shift;
    $('start-hour').value = state.window[0];
    $('end-hour').value = state.window[1];
  }

  function renderPhase() {
    const rows = phaseRows(state.vehicle, state.shift);
    cohort = model.pairedCohort(rows, state.minimum);
    const { amplitude } = state;
    $('amplitude').value = amplitude;
    $('amplitude-value').value = count(amplitude);
    $('amplitude').setAttribute('aria-valuetext', t(`${count(amplitude)} bikes per day`, `每天 ${count(amplitude)} 辆`));
    $('amplitude-rule').textContent = amplitude === 0
      ? t('AM net arrivals > 0 and PM net departures > 0.', '上午净还车、傍晚净借车，两项均大于 0。')
      : t(`At least ${count(amplitude)} net arrivals in the morning and ${count(amplitude)} net departures in the evening, per day.`, `上午日均净还至少 ${count(amplitude)} 辆，傍晚日均净借至少 ${count(amplitude)} 辆。`);
    const totals = countReversals(cohort, amplitude);
    $('phase-comparison').innerHTML = totals.map((total, day) => `<div${state.day === day ? ' class="phase-active"' : ''}><strong>${count(total)}</strong><span>${t(`${dayLabels[day]} reversals`, `${dayLabels[day]}反转站点`)}</span></div>`).join('');
    const overlap = cohort.filter(({ phase }) => phase.every(day => model.reversal(day.am, day.pm, amplitude) !== null)).length;
    $('phase-cohort').textContent = t(`${count(cohort.length)} stations compared in both groups. ${count(overlap)} reverse in both.`, `两组比较同一批 ${count(cohort.length)} 个站点，其中 ${count(overlap)} 个在两组中都反转。`);
    const current = rows.find(row => row.station.id === state.station.id);
    const contained = cohort.some(row => row.station.id === state.station.id);
    const dayValues = current.phase.map(({ am, pm }, day) => `<div><dt>${dayLabels[day]}</dt><dd>${t(`${fixed(am)} morning · ${fixed(pm)} evening`, `上午 ${fixed(am)} · 傍晚 ${fixed(pm)}`)}</dd></div>`).join('');
    $('phase-station').innerHTML = `<h3>${escape(state.station.name)}</h3><dl>${dayValues}</dl>${contained ? '' : `<p>${t('Outside the current comparison cohort.', '此站点未达到当前比较门槛。')}</p>`}`;
    const [am, pm] = model.phaseWindows(state.shift);
    $('phase-range').textContent = t(`Morning ${model.windowLabel(am)} · evening ${model.windowLabel(pm)} · net arrivals per day`, `上午 ${model.windowLabel(am)} · 傍晚 ${model.windowLabel(pm)} · 日均净还车数`);

    const width = Math.max(265, $('phase-plot').clientWidth);
    const height = width < 470 ? 286 : 345;
    const frame = { left: 52, right: width - 18, top: 16, bottom: height - 46 };
    const axes = [-1, 0, 1].flatMap(shift => phaseRows(state.vehicle, shift));
    const extent = Math.max(10, ...axes.map(({ phase }) => Math.max(...phase.flatMap(({ am, pm }) => [Math.abs(am), Math.abs(pm)]))));
    const step = Math.ceil(extent / 30) * 10;
    const side = step * 3;
    const x = value => frame.left + ((value + side) / (side * 2)) * (frame.right - frame.left);
    const y = value => frame.top + ((side - value) / (side * 2)) * (frame.bottom - frame.top);
    const lines = [-3, -2, -1, 0, 1, 2, 3].map(index => {
      if (width < 400 && index % 2 !== 0 && Math.abs(index) !== 3) return '';
      const value = index * step;
      const lineClass = index ? 'phase-gridline' : 'phase-zero';
      return `<line class="${lineClass}" x1="${x(value)}" y1="${frame.top}" x2="${x(value)}" y2="${frame.bottom}"/>
        <line class="${lineClass}" x1="${frame.left}" y1="${y(value)}" x2="${frame.right}" y2="${y(value)}"/>
        <text x="${x(value)}" y="${frame.bottom + 16}" text-anchor="middle">${value}</text>
        <text x="${frame.left - 7}" y="${y(value) + 4}" text-anchor="end">${value}</text>`;
    }).join('');
    const points = cohort.map(({ station, phase }) => {
      const { am, pm } = phase[state.day];
      const reverses = model.reversal(am, pm, amplitude) !== null;
      return `<circle class="phase-dot${reverses ? ' phase-reversal' : ''}${state.focus && !reverses ? ' phase-dim' : ''}" data-station="${escape(station.id)}" cx="${x(am)}" cy="${y(pm)}" r="${width < 470 ? 2.4 : 3.2}"><title>${escape(station.name)} · ${t(`${fixed(am)} AM · ${fixed(pm)} PM`, `上午 ${fixed(am)} · 傍晚 ${fixed(pm)}`)}</title></circle>`;
    }).join('');
    const [point, other] = [current.phase[state.day], current.phase[1 - state.day]];
    const currentX = x(point.am), currentY = y(point.pm), otherX = x(other.am), otherY = y(other.pm);
    const labelOnRight = currentX < frame.right - 130;
    const labelX = currentX + (labelOnRight ? 10 : -10);
    const labelY = Math.max(frame.top + 13, Math.min(frame.bottom - 7, currentY - 9));
    const shortName = state.station.name.split(' & ')[0];
    const label = shortName.length > 23 ? `${shortName.slice(0, 21)}…` : shortName;
    const selected = `<g class="phase-selection" pointer-events="none"><line x1="${currentX}" y1="${currentY}" x2="${otherX}" y2="${otherY}"/><circle class="phase-other" cx="${otherX}" cy="${otherY}" r="5"/>
      <circle class="phase-current${contained ? '' : ' outside-cohort'}" cx="${currentX}" cy="${currentY}" r="5.4"/>
      <text class="phase-selected-label" x="${labelX}" y="${labelY}" text-anchor="${labelOnRight ? 'start' : 'end'}">${escape(label)}</text></g>`;
    const limit = Math.min(amplitude, side);
    const boundary = amplitude > 0 && amplitude < side
      ? `<path class="phase-boundary" d="M${x(limit)},${frame.bottom} V${y(-limit)} H${frame.right}"/>` : '';
    $('phase-plot').innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${t(`Scatterplot of morning versus evening net flow for ${dayLabels[state.day]}. Search a station below for keyboard access.`, `${dayLabels[state.day]}站点早晚净流量散点图。可在下方使用键盘搜索站点。`)}">
      <rect class="phase-field" x="${frame.left}" y="${frame.top}" width="${frame.right - frame.left}" height="${frame.bottom - frame.top}"/>
      <rect class="phase-quadrant" x="${x(limit)}" y="${y(-limit)}" width="${frame.right - x(limit)}" height="${frame.bottom - y(-limit)}"/>
      ${lines}${boundary}${points}${selected}
      ${frame.right - x(limit) > 105 && frame.bottom - y(-limit) > 20 ? `<text class="phase-quadrant-label" x="${frame.right - 8}" y="${frame.bottom - 9}" text-anchor="end">${t('AM in, PM out', '上午净还 · 傍晚净借')}</text>` : ''}
      <text class="phase-axis-label" x="${(frame.left + frame.right) / 2}" y="${height - 7}" text-anchor="middle">${t('Morning net arrivals/day', '上午日均净还车数')}</text>
      <text class="phase-axis-label" transform="translate(13 ${(frame.bottom + frame.top) / 2}) rotate(-90)" text-anchor="middle">${t('Evening net arrivals/day', '傍晚日均净还车数')}</text></svg>`;
  }

  function within(station, bounds) {
    return station.lon !== null && station.lat !== null && station.lon >= bounds[0] && station.lon <= bounds[2]
      && station.lat >= bounds[1] && station.lat <= bounds[3];
  }

  function makeProjection(bounds, width, height) {
    const aspect = Math.cos((bounds[1] + bounds[3]) / 2 * Math.PI / 180);
    const scale = Math.min((width - 18) / ((bounds[2] - bounds[0]) * aspect), (height - 15) / (bounds[3] - bounds[1]));
    const midpoint = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
    return { point: ([lon, lat]) => [width / 2 + (lon - midpoint[0]) * scale * aspect, height / 2 - (lat - midpoint[1]) * scale], scale };
  }

  function ringsToPath(rings, projection) {
    return rings.map(ring => `M${ring.map(point => projection(point).map(n => n.toFixed(1)).join(',')).join('L')}Z`).join('');
  }

  function mixColor(from, to, share) {
    const channels = hex => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
    const first = channels(from);
    const second = channels(to);
    return `rgb(${first.map((value, i) => Math.round(value + (second[i] - value) * share)).join(',')})`;
  }

  function renderMap() {
    const { width, height } = $('map').getBoundingClientRect();
    if (width < 30 || height < 30) return;
    const bounds = state.extent === 'all' ? fullBounds : coreBounds;
    const projection = makeProjection(bounds, width, height);
    const { point } = projection;
    const visible = mapped.filter(station => within(station, bounds));
    const observations = visible.map(station => {
      const counts = countsFor(station);
      return { station, other: model.summarize(counts, 1 - state.day, state.window, meta.days[1 - state.day]),
        value: model.summarize(counts, state.day, state.window, meta.days[state.day]) };
    });
    const limit = Math.max(1, ...observations.flatMap(({ value, other }) => [Math.abs(value[state.metric]), Math.abs(other[state.metric])]));
    const maxVolume = Math.max(1, ...observations.flatMap(({ value, other }) => [value.volume, other.volume]));
    const active = observations.filter(({ value }) => value.volume > 0);
    const sorted = active.sort((a, b) => a.value.volume - b.value.volume);
    const selected = observations.find(({ station }) => station.id === state.station.id);
    const [lakeX, lakeY] = point(state.extent === 'all' ? [-87.55, 41.985] : [-87.577, 41.922]);
    const [loopX, loopY] = point([-87.646, 41.879]);
    const labelLakeX = Math.min(width - 64, Math.max(64, lakeX));
    const km = state.extent === 'all' ? 5 : 2;
    const length = km / 111 * projection.scale;
    const land = geography.areas.map(area => `<path d="${ringsToPath(area, point)}"/>`).join('');
    const lake = geography.lake.map(polygon => `<path d="${ringsToPath(polygon, point)}"/>`).join('');
    const circles = sorted.map(({ station, value }) => {
      const [x, y] = point([station.lon, station.lat]);
      const radius = 1.65 + 6.7 * Math.sqrt(value.volume / maxVolume);
      const scaled = Math.abs(value[state.metric]) / limit;
      const target = state.metric === 'volume' || value.net > 0 ? palette.incoming : palette.outgoing;
      const fill = value[state.metric] === 0 ? palette.neutral : mixColor(palette.pale, target, 0.4 + 0.6 * Math.sqrt(scaled));
      return `<circle class="map-dot" data-station="${escape(station.id)}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius.toFixed(1)}" fill="${fill}" stroke="#fafbf7" stroke-width=".65"/>`;
    }).join('');
    let selectedMark = '';
    if (selected) {
      const [x, y] = point([selected.station.lon, selected.station.lat]);
      const radius = 1.65 + 6.7 * Math.sqrt(selected.value.volume / maxVolume);
      selectedMark = `<circle cx="${x}" cy="${y}" r="${radius + 4.7}" fill="none" stroke="#fff" stroke-width="4" pointer-events="none"/>
        <circle class="map-dot" data-station="${escape(selected.station.id)}" cx="${x}" cy="${y}" r="${radius + 4.7}" fill="transparent" stroke="#163c41" stroke-width="1.7"/>`;
    }
    const background = `<g fill="#f2f4ec" stroke="#d7dfd8" stroke-width=".85" fill-rule="evenodd">${land}</g>
      <g fill="var(--lake)" stroke="#b6cfd4" stroke-width=".85" fill-rule="evenodd">${lake}</g>`;
    const labels = `<g pointer-events="none"><text class="map-label water-label" x="${labelLakeX}" y="${lakeY}" text-anchor="middle">${t('Lake Michigan', '密歇根湖')}</text>
      <text class="map-label" x="${loopX}" y="${loopY}" text-anchor="end">${t('The Loop', '卢普区')}</text></g>`;
    const scale = `<g fill="#466266" stroke="#466266" transform="translate(13 ${height - 13})">
      <path d="M0 -3V0H${length.toFixed(1)}V-3" fill="none" stroke-width="1"/>
      <text x="0" y="-6" stroke="none" font-size="11">${km} ${t('km', '公里')}</text></g>
      <g transform="translate(${width - 19} ${height - 26})" fill="#466266"><path d="M0 0L-4 9L0 7L4 9Z"/><text x="0" y="-3" text-anchor="middle" font-size="11">${t('N', '北')}</text></g>`;
    const mapLabel = [t('Chicago station map', '芝加哥站点地图'), dayLabels[state.day], model.windowLabel(state.window)].join(t(', ', '，'));
    $('map').innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(mapLabel)}">${background}${circles}${selectedMark}${labels}${scale}</svg>`;
    $('map-legend').innerHTML = state.metric === 'net'
      ? `<span class="legend-entry"><span class="map-swatch swatch-out"></span>${t('Net departures', '净借车')}</span><span class="legend-entry"><span class="map-swatch swatch-zero"></span>${t('Balanced', '借还平衡')}</span><span class="legend-entry"><span class="map-swatch swatch-in"></span>${t('Net arrivals', '净还车')}</span>`
      : `<span class="legend-entry"><span class="map-swatch swatch-in"></span>${t('Arrivals + departures', '还车与借车总次数')}</span>`;
    const displayedLimit = Number(limit.toFixed(1));
    $('map-count').textContent = state.metric === 'net'
      ? t(`${count(active.length)} active · ±${displayedLimit} net/day`, `${count(active.length)} 个活跃站点 · 日均净流量 ±${displayedLimit}`)
      : t(`${count(active.length)} active · 0–${displayedLimit} events/day`, `${count(active.length)} 个活跃站点 · 日均借还 0–${displayedLimit} 次`);
    $('map-count').title = t('Color scale is shared between day groups for the same map extent, vehicle and time window. Circle size shows average activity.', '地图范围、车型和时间窗口相同时，两组共用一套颜色尺度。圆点大小表示日均借还次数。');
    $('map-context').textContent = `${dayLabels[state.day]} · ${model.windowLabel(state.window)} · ${t('daily average', '日均')}`;
    $('map-tooltip').hidden = true;
  }

  function renderProfile() {
    const profiles = dayLabels.map((_, day) => model.hourly(selectedCounts, day, meta.days[day]));
    const [am, pm] = model.phaseWindows(state.shift).map(window => model.summarize(selectedCounts, state.day, window, meta.days[state.day]).net);
    $('station-title').textContent = state.station.name;
    $('station-context').textContent = `${dayLabels[state.day]} · ${t(`morning ${fixed(am)} · evening ${fixed(pm)} net/day`, `上午 ${fixed(am)} · 傍晚 ${fixed(pm)} 次净还车／日`)}`;
    $('day-legend').innerHTML = `<span class="legend-entry"><i class="line-key"></i>${dayLabels[state.day]}</span><span class="legend-entry"><i class="line-key dashed"></i>${dayLabels[1 - state.day]}</span>`;

    const series = [state.day, 1 - state.day].map(day => ({
      label: dayLabels[day], color: day === state.day ? palette.line : palette.gray, values: profiles[day],
    }));
    drawHourlyChart($('profile'), series, t('Hourly net arrivals minus departures per day. Use the From and To controls to choose hours.', '每小时日均净还车数，即还车减去借车。可用起止时间控件选择小时。'), state.window);
  }

  function drawHourlyChart(container, series, description, brushWindow = null) {
    const width = Math.max(220, container.clientWidth);
    const height = 145;
    const left = 34, right = 10, top = 14, bottom = 25;
    const unit = (width - left - right) / 24;
    const extent = Math.max(1, ...series.flatMap(({ values }) => values.map(item => Math.abs(item.net))));
    const increment = 10 ** Math.floor(Math.log10(extent));
    const step = Math.ceil(extent / (2 * increment)) * increment;
    const x = hour => left + unit * hour;
    const y = value => top + (1 - (value + step * 2) / (step * 4)) * (height - top - bottom);
    const yAxis = [-2, -1, 0, 1, 2].map(n => {
      const value = n * step;
      return `<line x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}" stroke="${n ? '#e5eded' : '#a9bec0'}"/><text x="${left - 7}" y="${y(value) + 4}" text-anchor="end">${value > 0 ? '+' : ''}${value}</text>`;
    }).join('');
    const xAxis = [0, 4, 8, 12, 16, 20, 24].map(hour => `<text x="${x(hour)}" y="${height - 7}" text-anchor="${hour === 24 ? 'end' : 'middle'}">${String(hour).padStart(2, '0')}</text>`).join('');
    function line({ values, color }, dashed) {
      const path = values.map((item, hour) => `${hour ? 'L' : 'M'}${x(hour + 0.5)},${y(item.net)}`).join('');
      return `<path d="${path}" fill="none" stroke="${color}" stroke-width="${dashed ? 1.9 : 2.45}" ${dashed ? 'stroke-dasharray="5 3"' : ''} stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    const netUnit = t('net/day', '次净还车／日');
    const hits = model.hours.map(hour => {
      const label = series.map(({ label, values }) => `${escape(label)} ${fixed(values[hour].net)} ${netUnit}`).join(' · ');
      return `<rect data-hour="${hour}" x="${x(hour)}" y="${top}" width="${unit}" height="${height - top - bottom}" fill="transparent"><title>${model.windowLabel([hour, hour + 1])} · ${label}</title></rect>`;
    }).join('');
    const selection = brushWindow ? `<rect id="profile-selection" x="${x(brushWindow[0])}" y="${top}" width="${unit * (brushWindow[1] - brushWindow[0])}" height="${height - top - bottom}" fill="#e6f2f1"/>` : '';
    container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(description)}" data-unit="${unit}" data-left="${left}" font-size="11" fill="currentColor">
      ${selection}${yAxis}${xAxis}${line(series[0], false)}${line(series[1], true)}${hits}</svg>`;
  }

  function rankRows() {
    if (state.rank === 'reversal') {
      return cohort.map(({ station, phase }) => {
        const { am, pm } = phase[state.day];
        return { station, am, pm, value: model.reversal(am, pm, state.amplitude) };
      }).filter(row => row.value !== null).sort((a, b) => b.value - a.value || a.station.name.localeCompare(b.station.name));
    }
    if (state.rank === 'similar' && model.summarize(selectedCounts, state.day, [0, 24], meta.days[state.day]).volume < 5) {
      return null;
    }
    const currentProfile = model.hourly(selectedCounts, state.day, meta.days[state.day]).map(hour => hour.net);
    return stations.map(station => {
      const counts = countsFor(station);
      const days = meta.days[state.day];
      if (station.id === state.station.id || model.summarize(counts, state.day, [0, 24], days).volume < 5) {
        return { station, value: null };
      }
      const profile = model.hourly(counts, state.day, days).map(hour => hour.net);
      return { station, value: model.cosineDistance(currentProfile, profile) };
    }).filter(row => row.value !== null)
      .sort((a, b) => a.value - b.value || a.station.name.localeCompare(b.station.name));
  }

  function renderRanking() {
    const rows = rankRows();
    const reversal = state.rank === 'reversal';
    const choices = rows?.slice(0, 4) || [];
    $('neighbor-comparison').hidden = reversal || !choices.length;
    if (rows === null) {
      $('rank-context').textContent = `${dayLabels[state.day]} · ${t('sparse profile', '记录较少')}`;
      $('ranking').innerHTML = `<p class="empty">${t('This station averages fewer than five events per day. Choose a busier station to compare rhythms.', '此站日均借还不足 5 次。请选择活动较多的站点比较节奏。')}</p>`;
      return;
    }
    const shiftLabel = state.shift ? ` · ${state.shift < 0 ? t('1h earlier', '提前 1 小时') : t('1h later', '推迟 1 小时')}` : '';
    $('rank-context').textContent = reversal
      ? `${dayLabels[state.day]} · ${count(rows.length)} ${t('reversals', '个反转站点')} · ${t(`minimum ${state.amplitude} bikes/day`, `幅度门槛 ${state.amplitude} 辆／日`)}${shiftLabel}`
      : t(`${dayLabels[state.day]} · Choose from the ${choices.length} closest of ${count(rows.length)} stations.`, `${dayLabels[state.day]} · 从 ${count(rows.length)} 个可比站点中，选取最相似的 ${choices.length} 站进行对照。`);
    if (!rows.length) {
      if (!reversal) $('rank-context').textContent = dayLabels[state.day];
      $('ranking').innerHTML = `<p class="empty">${reversal ? t('No stations meet this reversal minimum.', '没有站点达到当前反转幅度门槛。') : t('No comparable stations for this selection.', '当前条件下没有可比较的站点。')}</p>`;
      return;
    }
    if (!reversal && !choices.some(({ station }) => station === state.neighbor)) {
      state.neighbor = choices[0].station;
    }
    const header = reversal ? headerCells(['AM net/day', '上午日均净还车'], ['PM net/day', '傍晚日均净还车']) : headerCells(['Cosine distance', '余弦距离']);
    const body = choices.map(({ station, am, pm, value }) => {
      const id = escape(station.id), name = escape(station.name);
      if (reversal) return `<tr class="${station === state.station ? 'selected' : ''}"><td><button class="station-button" data-station="${id}" type="button">${name}</button></td><td>${flow(am)}</td><td>${flow(pm)}</td></tr>`;
      return `<tr><td><label class="neighbor-option"><input name="neighbor" type="radio" value="${id}" ${station === state.neighbor ? 'checked' : ''}>${name}</label></td><td>${value.toFixed(3)}</td></tr>`;
    }).join('');
    $('ranking').innerHTML = `<table><thead><tr>${headerCells(['Station', '站点'])}${header}</tr></thead><tbody>${body}</tbody></table>`;
    if (!reversal) renderNeighborChart();
  }

  function renderNeighborChart() {
    if ($('neighbor-comparison').hidden) return;
    const days = meta.days[state.day];
    const series = [
      { label: state.station.name, color: palette.line, values: model.hourly(selectedCounts, state.day, days) },
      { label: state.neighbor.name, color: palette.outgoing, values: model.hourly(countsFor(state.neighbor), state.day, days) },
    ];
    const context = `${dayLabels[state.day]} · ${$('vehicle').selectedOptions[0].textContent}`;
    $('neighbor-context').textContent = context;
    $('neighbor-legend').innerHTML = series.map(({ label }, index) => {
      const role = index ? t('Neighbor', '相似站') : t('Reference', '参考站');
      return `<span class="legend-entry"><i class="line-key ${index ? 'neighbor-key' : 'reference-key'}" aria-hidden="true"></i>${role} · ${escape(label)}</span>`;
    }).join('');
    drawHourlyChart($('neighbor-chart'), series, [t('Hourly net arrivals per day', '每小时日均净还车数'), context, ...series.map(s => s.label)].join(' · '));
  }

  function renderEvidence() {
    $('evidence-station').textContent = state.station.name;
    $('counts-context').textContent = `${model.windowLabel(state.window)} · ${t('raw counts and daily rate', '原始计数与日均值')}`;
    const groups = dayLabels.map((_, day) => model.summarize(selectedCounts, day, state.window, meta.days[day]));
    const countRows = dayLabels.map((label, day) => {
      const summary = groups[day];
      return `<tr class="${day === state.day ? 'emphasis' : ''}"><th scope="row">${label}</th><td>${meta.days[day]}</td><td>${count(summary.out)}</td><td>${count(summary.in)}</td><td>${flow(summary.net)}</td></tr>`;
    }).join('');
    const rates = groups.map((group, day) => [group.out / meta.days[day], group.in / meta.days[day]]);
    const maxRate = Math.max(1, ...rates.flat());
    const strips = rates.map(([departures, arrivals], day) => `<div class="balance-row" aria-label="${dayLabels[day]}${t(`, ${departures.toFixed(1)} daily departures, ${arrivals.toFixed(1)} daily arrivals`, `，日均借车 ${departures.toFixed(1)} 次，还车 ${arrivals.toFixed(1)} 次`)}">
      <span>${dayLabels[day]}</span><span class="balance-value text-out">${departures.toFixed(1)}</span>
      <span class="balance-track" aria-hidden="true"><i style="width:${50 * departures / maxRate}%"></i><i style="width:${50 * arrivals / maxRate}%"></i></span>
      <span class="balance-value text-in">${arrivals.toFixed(1)}</span></div>`).join('');
    $('counts').innerHTML = `<div class="table-wrap"><table class="metrics-table"><thead><tr>${headerCells(['Day group', '日期分组'], ['Days', '天数'], ['Departures', '借车数'], ['Arrivals', '还车数'], ['Net/day', '日均净还车'])}</tr></thead><tbody>${countRows}</tbody></table></div>
      <div class="balance"><p>${t('<span class="text-out">Departures</span> and <span class="text-in">arrivals</span> per day', '日均<span class="text-out">借车</span>与<span class="text-in">还车</span>次数')}</p>${strips}</div>`;

    const [amWindow, pmWindow] = model.phaseWindows(state.shift);
    $('sensitivity-context').textContent = `${dayLabels[state.day]} · ${model.windowLabel(amWindow)} / ${model.windowLabel(pmWindow)} · ${t(`minimum ${state.amplitude} bikes/day`, `幅度门槛 ${state.amplitude} 辆／日`)}`;
    let weeksReversed = 0;
    const weekRows = meta.weeks.map((week, index) => {
      const counts = countsFor(state.station, index + 1);
      const days = week.days[state.day];
      const [am, pm] = [amWindow, pmWindow].map(window => model.summarize(counts, state.day, window, days).net);
      const reverses = model.reversal(am, pm, state.amplitude) !== null;
      weeksReversed += Number(reverses);
      const label = t(week.label, `${week.label.replace(/^Sep /, '9 月 ')} 日`);
      return `<tr><th scope="row">${escape(label)}</th><td>${flow(am)}</td><td>${flow(pm)}</td><td>${reverses ? t('Yes', '是') : t('No', '否')}</td></tr>`;
    }).join('');
    $('sensitivity').innerHTML = `<div class="table-wrap"><table class="metrics-table"><thead><tr>${headerCells(['Week', '周次'], ['AM net/day', '上午日均净还车'], ['PM net/day', '傍晚日均净还车'], ['Reverses', '反转'])}</tr></thead><tbody>${weekRows}</tbody></table></div>
      <p class="footnote">${t(`${weeksReversed} of ${meta.weeks.length} complete weeks reverse under this definition.`, `${meta.weeks.length} 个完整周中，有 ${weeksReversed} 周符合当前的反转定义。`)}</p>`;
  }

  function render() {
    selectedCounts = countsFor(state.station);
    renderControls();
    renderPhase();
    renderMap();
    renderProfile();
    renderRanking();
    renderEvidence();
  }

  function announce() {
    $('status').textContent = [state.station.name, dayLabels[state.day], model.windowLabel(state.window)].join(t(', ', '，')) + t('.', '。');
  }

  function chooseStation(id) {
    const station = stationLookup.get(id);
    if (!station) return;
    if (station !== state.station) state.neighbor = null;
    state.station = station;
    const bounds = state.extent === 'core' ? coreBounds : fullBounds;
    if (station.lat !== null && !within(station, bounds)) state.extent = 'all';
    render();
    announce();
  }

  function setWindow(first, last) {
    state.window = [first, last];
    render();
    announce();
  }

  function chooseGroup(group, attr, apply) {
    $(group).addEventListener('click', event => {
      const button = event.target.closest(`button[data-${attr}]`);
      if (!button) return;
      apply(button.dataset[attr]);
      render();
      announce();
    });
  }

  function change(id, apply) {
    $(id).addEventListener('change', event => {
      apply(event.target.value);
      render();
      announce();
    });
  }

  $('start-hour').innerHTML = model.hours.map(hour => `<option value="${hour}">${model.clockLabel(hour)}</option>`).join('');
  $('end-hour').innerHTML = model.hours.map(hour => `<option value="${hour + 1}">${model.clockLabel(hour + 1)}</option>`).join('');
  const alphabetical = [...stations].sort((a, b) => a.name.localeCompare(b.name));
  $('station-options').innerHTML = alphabetical.map(station => `<option value="${escape(`${station.name} (${station.id})`)}"></option>`).join('');

  chooseGroup('day-group', 'day', day => { state.day = Number(day); });
  chooseGroup('window-group', 'window', value => {
    const index = ['7,10', '16,19'].indexOf(value);
    state.window = index < 0 ? [0, 24] : model.phaseWindows(state.shift)[index];
  });
  chooseGroup('map-tools', 'extent', extent => { state.extent = extent; });
  chooseGroup('rank-modes', 'rank', rank => { state.rank = rank; });
  change('vehicle', value => { state.vehicle = value; });
  change('minimum', value => { state.minimum = Number(value); });
  $('ranking').addEventListener('change', event => {
    if (event.target.name !== 'neighbor') return;
    state.neighbor = stationLookup.get(event.target.value);
    renderNeighborChart();
  });
  $('neighbor-reference').addEventListener('click', () => {
    if (state.neighbor) chooseStation(state.neighbor.id);
  });
  $('amplitude').addEventListener('input', event => {
    state.amplitude = event.target.valueAsNumber;
    renderPhase();
    if (state.rank === 'reversal') renderRanking();
    renderEvidence();
  });
  change('map-metric', value => { state.metric = value; });
  change('shift', value => {
    const active = model.phaseWindows(state.shift).findIndex(span => span.join(',') === state.window.join(','));
    state.shift = Number(value);
    if (active >= 0) state.window = model.phaseWindows(state.shift)[active];
  });
  change('start-hour', value => { state.window = [Number(value), Math.max(Number(value) + 1, state.window[1])]; });
  change('end-hour', value => { state.window = [Math.min(Number(value) - 1, state.window[0]), Number(value)]; });

  $('example').addEventListener('click', () => {
    Object.assign(state, initialState);
    $('station-search').value = '';
    $('station-search').setCustomValidity('');
    render();
    announce();
  });
  $('focus-reversals').addEventListener('click', () => {
    state.focus = !state.focus;
    renderControls();
    renderPhase();
  });
  $('station-search').addEventListener('input', () => $('station-search').setCustomValidity(''));
  $('station-form').addEventListener('submit', event => {
    event.preventDefault();
    const query = $('station-search').value.trim().toLowerCase();
    if (!query) return;
    const located = alphabetical.find(station => station.id.toLowerCase() === query || `${station.name} (${station.id})`.toLowerCase() === query)
      || alphabetical.find(station => station.name.toLowerCase().includes(query));
    if (!located) {
      $('station-search').setCustomValidity(t('No matching station. Try part of a name or the station ID.', '未找到匹配的站点。请尝试英文站名的一部分或站点编号。'));
      $('station-search').reportValidity();
      return;
    }
    $('station-search').value = `${located.name} (${located.id})`;
    chooseStation(located.id);
  });
  for (const view of ['map', 'ranking', 'phase-plot']) {
    $(view).addEventListener('click', event => {
      const node = event.target.closest('[data-station]');
      if (!node) return;
      const keyboard = view === 'ranking' && event.detail === 0;
      chooseStation(node.dataset.station);
      if (keyboard) {
        const next = [...$('ranking').querySelectorAll('[data-station]')].find(item => item.dataset.station === node.dataset.station);
        (next || $('station-title')).focus({ preventScroll: true });
      }
    });
  }

  $('map').addEventListener('pointermove', event => {
    const tooltip = $('map-tooltip');
    const node = event.target.closest('[data-station]');
    if (!node || event.pointerType === 'touch') { tooltip.hidden = true; return; }
    const station = stationLookup.get(node.dataset.station);
    const summary = model.summarize(countsFor(station), state.day, state.window, meta.days[state.day]);
    const value = state.metric === 'net' ? `${fixed(summary.net)} ${t('net/day', '次净还车／日')}` : `${summary.volume.toFixed(1)} ${t('events/day', '次借还／日')}`;
    tooltip.innerHTML = `<strong>${escape(station.name)}</strong><span>${value} · ${model.windowLabel(state.window)}</span>`;
    tooltip.hidden = false;
    const box = $('map-canvas').getBoundingClientRect();
    tooltip.style.left = `${Math.max(4, Math.min(box.width - tooltip.offsetWidth - 4, event.clientX - box.left + 12))}px`;
    tooltip.style.top = `${Math.max(4, Math.min(box.height - tooltip.offsetHeight - 4, event.clientY - box.top + 12))}px`;
  });
  $('map').addEventListener('pointerleave', () => { $('map-tooltip').hidden = true; });

  function pointerHour(event, svg) {
    const bounds = svg.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * svg.viewBox.baseVal.width / bounds.width;
    return Math.max(0, Math.min(23, Math.floor((x - Number(svg.dataset.left)) / Number(svg.dataset.unit))));
  }

  $('profile').addEventListener('pointerdown', event => {
    const hit = event.target.closest('[data-hour]');
    if (!hit || event.button !== 0) return;
    const svg = hit.ownerSVGElement;
    brush = { svg, first: Number(hit.dataset.hour), pointer: event.pointerId };
    svg.setPointerCapture(event.pointerId);
  });
  $('profile').addEventListener('pointermove', event => {
    if (!brush || event.pointerId !== brush.pointer) return;
    const current = pointerHour(event, brush.svg);
    const unit = Number(brush.svg.dataset.unit);
    const highlight = $('profile-selection');
    highlight.setAttribute('x', Number(brush.svg.dataset.left) + unit * Math.min(brush.first, current));
    highlight.setAttribute('width', unit * (Math.abs(brush.first - current) + 1));
  });
  $('profile').addEventListener('pointerup', event => {
    if (!brush || event.pointerId !== brush.pointer) return;
    const current = pointerHour(event, brush.svg);
    const first = brush.first;
    brush = null;
    setWindow(Math.min(first, current), Math.max(first, current) + 1);
  });
  $('profile').addEventListener('pointercancel', () => { brush = null; renderProfile(); });

  $('load-status').hidden = true;
  $('atlas').hidden = false;
  render();
  const onResize = () => { renderMap(); renderPhase(); if (!brush) renderProfile(); renderNeighborChart(); };
  const observer = new ResizeObserver(onResize);
  observer.observe($('map-canvas'));
  observer.observe($('profile'));
  observer.observe($('phase-plot'));
})();
