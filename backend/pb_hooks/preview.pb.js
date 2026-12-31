routerAdd("POST", "/api/link-preview", e => {
  const url = e.requestInfo().body.url;
  if (typeof url !== "string" || url.length > 2048) throw new BadRequestError("Invalid link.");
  const response = $http.send({
    url: "http://127.0.0.1:8092/preview", method: "POST", timeout: 8,
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify({url, user:e.auth.id}),
  });
  return e.json(200, response.json);
}, $apis.requireAuth("users"));
