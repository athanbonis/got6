import { bannerText } from "./bannerText.js"

interface BannerProps {
  signedOut: boolean
  reachable: boolean
  engineUp: boolean
}

export function Banner({ signedOut, reachable, engineUp }: BannerProps) {
  const text = bannerText({ signedOut, reachable, engineUp })
  if (text === null) return null
  return (
    <div className="banner" role="status">
      {text}
    </div>
  )
}
