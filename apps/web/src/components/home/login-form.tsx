"use client"

import { useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Settings2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/base/input/input"
import {
  Field,
  FieldGroup,
} from "@/components/ui/field"
import { getToken, setToken } from "@/lib/auth"
import { loginRedirectUrl } from "@/lib/routes"
import { ApiError } from "@flow-spaces/sdk"
import { sdk } from "@/lib/sdk"
import { useAccountStore } from "@/stores/account"
import { nativeNavigate } from "@/lib/navigate"
import {
  type ServerConfig,
  loadServers,
  saveServers,
  loadActiveId,
  saveActiveId,
  setActiveServerCookie,
} from "@/lib/server"
import { ServerManagerDialog } from "@/components/sidebar/server-manager-dialog"

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"form">) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const t = useTranslations("login")
  const [username, setUsername] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [signup, setSignup] = useState(false)
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const [servers, setServers] = useState<ServerConfig[]>(loadServers)
  const [activeId, setActiveId] = useState(loadActiveId)
  const [managerOpen, setManagerOpen] = useState(false)

  const handleLogin = async () => {
    setLoading(true)
    setError("")
    try {
      const data = signup ? await sdk.auth.register(username, password, displayName.trim()) : await sdk.auth.login(password, username)
      const previous = getToken()
      if (previous && previous !== data.token) await sdk.auth.logout()
      setToken(data.token)
      useAccountStore.setState({ loaded: false, name: data.user.displayName || data.user.username || '', avatarUrl: null })
      const target = loginRedirectUrl(searchParams.toString())
      const canReturn = data.user.role === "root" || target.startsWith("/share/") ||
        /^\/mini-apps\/?(?:[?#]|$)/.test(target)
      nativeNavigate(router, canReturn ? target : "/account", true)
    } catch (err) {
      let message = t("networkError")
      if (err instanceof ApiError) {
        try { message = JSON.parse(err.body).error || t("loginFailed") }
        catch { message = t("loginFailed") }
      }
      setError(message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <form className={cn("flex flex-col gap-6", className)} {...props} onSubmit={e => { e.preventDefault(); if (!loading) void handleLogin() }}>
        <FieldGroup>
          <div className="flex flex-col items-center gap-1 text-center">
            <h1 className="text-2xl font-bold">{signup ? t("register") : t("title")}</h1>
            <p className="text-sm text-balance text-muted-foreground">
              {signup ? t("signupHint") : t("subtitle")}
            </p>
          </div>
          <Input label={t("username")} value={username} autoComplete="username" onChange={setUsername} autoFocus isRequired />
          {signup && <Input label={t("displayName")} value={displayName} maxLength={32} autoComplete="nickname" onChange={setDisplayName} />}
          <Input label={t("secretKey")} type="password" value={password} onChange={setPassword}
            autoComplete={signup ? "new-password" : "current-password"} isRequired />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Field>
            <Button type="submit" disabled={loading}>
              {loading ? t("verifying") : signup ? t("register") : t("login")}
            </Button>
          </Field>
          <Button type="button" variant="ghost" disabled={loading} onClick={() => { setSignup(!signup); setError(""); setPassword("") }}>
            {signup ? t("login") : t("register")}
          </Button>
          <Field>
            <Button
              variant="outline"
              type="button"
              onClick={() => setManagerOpen(true)}
            >
              <Settings2 className="size-4 mr-2" />
              {t("manageServers")}
            </Button>
          </Field>
        </FieldGroup>
      </form>

      <ServerManagerDialog
        open={managerOpen}
        onOpenChange={setManagerOpen}
        servers={servers}
        activeId={activeId}
        onUpdate={(updated) => {
          setServers(updated)
          saveServers(updated)
        }}
        onRemove={(id) => {
          if (id === "default") return
          const updated = servers.filter((s) => s.id !== id)
          setServers(updated)
          saveServers(updated)
          if (activeId === id) {
            const fallback = updated.find((s) => s.id === "default") || updated[0]
            if (fallback) {
              setActiveId(fallback.id)
              saveActiveId(fallback.id)
              setActiveServerCookie(fallback.url)
            }
          }
        }}
        onSwitch={(server) => {
          setActiveId(server.id)
          saveActiveId(server.id)
          setActiveServerCookie(server.url)
        }}
      />
    </>
  )
}
