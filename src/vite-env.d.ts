/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GEMINI_API_KEY?: string;
  readonly FIRECRAWL_API_KEY?: string;
  readonly GROQ_API_KEY?: string;
  readonly OPENROUTER_API_KEY?: string;
  readonly PLACES_API_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
