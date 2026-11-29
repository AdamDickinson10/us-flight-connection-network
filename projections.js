/* Shared by the browser and geometry validation. D3 + TopoJSON are local vendors. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.FlightGeometry = factory;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (d3, topojson, topology) {
  const features = topojson.feature(topology, topology.objects.states).features
    .filter(f => Number(f.id) < 60); // 50 states and DC; no territories on this canvas.
  const mainland = {type: 'FeatureCollection', features: features.filter(f => !['02', '15'].includes(f.id))};
  const alaska = features.find(f => f.id === '02');
  const hawaii = features.find(f => f.id === '15');
  // Mercator gives the contiguous states a fuller, more natural vertical shape.
  const lower48 = d3.geoMercator().precision(0.4).fitExtent([[370, 35], [1120, 610]], mainland);
  // Keep Alaska and Hawaii independently scaled and positioned on the same projection family.
  const ak = d3.geoMercator().rotate([154, 0]).precision(0.4).fitExtent([[25, 55], [300, 245]], alaska);
  const hi = d3.geoMercator().precision(0.4).fitExtent([[155, 420], [280, 505]], hawaii);
  const projection = state => state === 'AK' || state === '02' ? ak : state === 'HI' || state === '15' ? hi : lower48;
  const point = a => projection(a.state)([a.longitude, a.latitude]);
  const statePath = f => d3.geoPath(projection(f.id))(f);
  function curve(a, b) {
    // Curves are diagrammatic links in the composite map, not geographic flight tracks.
    const [x1, y1] = a, [x2, y2] = b, dx = x2 - x1, dy = y2 - y1;
    const bend = Math.min(0.12, 45 / Math.max(1, Math.hypot(dx, dy)));
    return `M${x1},${y1}Q${(x1+x2)/2-dy*bend},${(y1+y2)/2+dx*bend},${x2},${y2}`;
  }
  return {features, projection, point, statePath, curve, width: 1200, height: 630};
});
