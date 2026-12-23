const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client'

interface GoogleCodeResponse {
  code?: string
  error?: string
}

interface GoogleCodeClientError {
  type?: string
  message?: string
}

interface GoogleCodeClient {
  requestCode: () => void
}

interface GoogleCodeClientConfig {
  client_id: string
  scope: string
  ux_mode: 'popup'
  callback: (response: GoogleCodeResponse) => void
  error_callback?: (error: GoogleCodeClientError) => void
}

interface GoogleOAuth2Namespace {
  initCodeClient: (config: GoogleCodeClientConfig) => GoogleCodeClient
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleOAuth2Namespace
      }
    }
  }
}

let gisLoadPromise: Promise<void> | null = null

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google sign-in is unavailable in this environment.'))
  }

  if (window.google?.accounts?.oauth2) {
    return Promise.resolve()
  }

  if (gisLoadPromise) {
    return gisLoadPromise
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`)
    const script = existing ?? document.createElement('script')
    const created = !existing

    const handleLoad = () => {
      cleanup()
      if (window.google?.accounts?.oauth2) {
        resolve()
      } else {
        gisLoadPromise = null
        reject(new Error('Google sign-in failed to initialize. Please try again.'))
      }
    }

    const handleError = () => {
      cleanup()
      gisLoadPromise = null
      if (created && script.parentNode) {
        script.parentNode.removeChild(script)
      }
      reject(new Error('Could not load Google Sign-In. Please check your connection and try again.'))
    }

    const cleanup = () => {
      script.removeEventListener('load', handleLoad)
      script.removeEventListener('error', handleError)
    }

    script.addEventListener('load', handleLoad)
    script.addEventListener('error', handleError)

    if (created) {
      script.src = GIS_SCRIPT_SRC
      script.async = true
      script.defer = true
      document.head.appendChild(script)
    }
  })

  return gisLoadPromise
}

export async function requestGoogleAuthCode(clientId: string): Promise<string | null> {
  await loadGoogleIdentityScript()

  const oauth2 = window.google?.accounts?.oauth2
  if (!oauth2) {
    throw new Error('Google sign-in is unavailable. Please try again.')
  }

  return new Promise<string | null>((resolve, reject) => {
    let settled = false

    const client = oauth2.initCodeClient({
      client_id: clientId,
      scope: 'openid email profile',
      ux_mode: 'popup',
      callback: (response) => {
        if (settled) return
        settled = true
        if (response.code) {
          resolve(response.code)
        } else {
          reject(new Error('Google sign-in failed. Please try again.'))
        }
      },
      error_callback: (error) => {
        if (settled) return
        settled = true
        if (error?.type === 'popup_closed') {
          resolve(null)
        } else if (error?.type === 'popup_failed_to_open') {
          reject(new Error('Popup was blocked. Please allow popups and try again.'))
        } else {
          reject(new Error('Google sign-in failed. Please try again.'))
        }
      },
    })

    try {
      client.requestCode()
    } catch {
      if (!settled) {
        settled = true
        reject(new Error('Google sign-in failed. Please try again.'))
      }
    }
  })
}
