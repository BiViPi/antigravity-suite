if ($env:GEMINI_API_KEY -eq 'agy-gpt-local') {
    Remove-Item -Path Env:CLOUD_CODE_URL, Env:GOOGLE_GEMINI_BASE_URL, Env:AICODE_ENDPOINT_URL, Env:GEMINI_API_KEY -ErrorAction SilentlyContinue
}
