migrate((app) => {
  const settings = app.settings();
  const rules = Array.from(settings.rateLimits.rules || []);
  const labels = ["POST /api/collections/users/auth-with-password", "POST /api/register"];
  settings.rateLimits.rules = [
    { label: labels[0], audience: "", duration: 60, maxRequests: 20 },
    { label: labels[1], audience: "", duration: 60, maxRequests: 10 },
    ...rules.filter((rule) => !labels.includes(rule.label)),
  ];
  settings.rateLimits.enabled = true;
  app.save(settings);
});
