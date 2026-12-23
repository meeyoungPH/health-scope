- The HealthScope dashboard loads new WAHIS export files by itself. Its local
  server runs the operator's import script at startup and every hour, and the
  open page picks up the result. A file that fails the checks is held, and the
  dashboard says so. It also says when no new file has arrived in 14 days
  (parkmee, #12).
