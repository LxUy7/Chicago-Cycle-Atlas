'use strict';

const FlowModel = (() => {
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  const morning = [7, 10];
  const evening = [16, 19];

  function summarize(counts, day, window, days) {
    let departures = 0;
    let arrivals = 0;
    const offset = day * 48;
    for (let hour = window[0]; hour < window[1]; hour += 1) {
      departures += counts[offset + hour];
      arrivals += counts[offset + 24 + hour];
    }
    return { out: departures, in: arrivals, net: (arrivals - departures) / days, volume: (arrivals + departures) / days };
  }

  function hourly(counts, day, days) {
    return hours.map(hour => summarize(counts, day, [hour, hour + 1], days));
  }

  function combineCounts(categories, mode) {
    if (mode === 'classic') return categories[0];
    if (mode === 'electric') return categories[1];
    return categories[0].map((value, index) => value + categories[1][index]);
  }

  function reversal(am, pm, minimum = 0) {
    const weakerWindow = Math.min(am, -pm);
    return weakerWindow > 0 && weakerWindow >= minimum ? am - pm : null;
  }

  function phaseWindows(shift = 0) {
    return [morning, evening].map(window => window.map(hour => hour + shift));
  }

  function stationPhase(counts, days, shift = 0) {
    const [morningWindow, eveningWindow] = phaseWindows(shift);
    return days.map((dateCount, day) => ({
      am: summarize(counts, day, morningWindow, dateCount).net,
      pm: summarize(counts, day, eveningWindow, dateCount).net,
      activity: summarize(counts, day, [0, 24], dateCount).volume,
    }));
  }

  function pairedCohort(rows, minimum) {
    return rows.filter(row => row.phase.every(day => day.activity > 0 && day.activity >= minimum));
  }

  function cosineDistance(first, second) {
    const firstLength = Math.hypot(...first);
    const secondLength = Math.hypot(...second);
    if (!firstLength || !secondLength) return null;
    const dot = first.reduce((sum, value, index) => sum + value * second[index], 0);
    const similarity = Math.min(1, Math.max(-1, dot / (firstLength * secondLength)));
    return 1 - similarity;
  }

  function clockLabel(hour) {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  function windowLabel(window) {
    return `${clockLabel(window[0])}–${clockLabel(window[1])}`;
  }

  return { hours, morning, evening, summarize, hourly, combineCounts, reversal, phaseWindows, stationPhase, pairedCohort, cosineDistance, clockLabel, windowLabel };
})();

if (typeof module !== 'undefined') module.exports = FlowModel;
