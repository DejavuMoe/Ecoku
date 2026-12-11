<script lang="ts">
  import { tick } from 'svelte'

  import { useAdminStore } from '../stores/admin.svelte'

  const store = useAdminStore()

  type Field = 'username' | 'password' | 'confirm'
  // After admin reset-password the account may already have another name; keep it unless changed here.
  const currentUsername = store.setupUsername || 'admin'
  let username = $state(currentUsername)
  let password = $state('')
  let confirm = $state('')
  let showPassword = $state(false)
  let localError = $state('')
  // The field the message is about is marked invalid and points at it.
  let invalidField = $state<Field | ''>('')
  const inputs: Partial<Record<Field, HTMLInputElement>> = {}

  async function reject(field: Field, message: string) {
    localError = message
    invalidField = field
    await tick()
    inputs[field]?.focus()
  }
  async function submit() {
    if (store.passwordSetupBusy) return
    localError = ''
    invalidField = ''
    if (!username.trim()) return reject('username', `请输入用户名，或保留 ${currentUsername}。`)
    if ([...password].length < 12 || new TextEncoder().encode(password).length > 72)
      return reject('password', '新密码至少 12 个字符，且不能超过 72 个 UTF-8 字节。')
    if (password !== confirm) return reject('confirm', '两次输入的密码不一致。')
    await store.completeInitialSetup(username, password)
  }
  const invalid = (field: Field) => (invalidField === field && localError ? 'true' : undefined)
  const describedBy = (field: Field) => (invalidField === field && localError ? 'setup-error' : undefined)
  function edited(field: Field) {
    if (invalidField === field) invalidField = ''
  }
</script>

<main aria-labelledby="setup-title" class="auth">
  <section class="auth-sheet">
    <div aria-hidden="true" class="auth-brand">
      <svg class="seal"><use href="#ecoku-seal"></use></svg><span class="wordmark">Ecoku</span>
    </div>
    <form
      novalidate
      onsubmit={(event) => {
        event.preventDefault()
        submit()
      }}
      class="auth-form first-login-form"
    >
      <h1 id="setup-title" tabindex="-1">设置你的密码</h1>
      <p class="first-login-intro">更换临时密码后，即可进入管理后台。用户名可以保留为 {currentUsername}。</p>
      {#if store.passwordSetupMessage || localError}<p id="setup-error" role="alert" class="notice notice-error">
          {store.passwordSetupMessage || localError}
        </p>{/if}<label class="rule"
        ><span class="rule-label">用户名</span><input
          id="setup-username"
          bind:this={inputs.username}
          bind:value={username}
          oninput={() => edited('username')}
          aria-invalid={invalid('username')}
          aria-describedby={describedBy('username')}
          autocomplete="username"
          maxlength="80"
          required
          readonly={store.passwordSetupBusy}
        /></label
      ><label class="rule"
        ><span class="rule-label">新密码</span><input
          id="setup-password"
          bind:this={inputs.password}
          bind:value={password}
          oninput={() => edited('password')}
          aria-invalid={invalid('password')}
          aria-describedby={describedBy('password')}
          type={showPassword ? 'text' : 'password'}
          autocomplete="new-password"
          required
          readonly={store.passwordSetupBusy}
        /></label
      ><label class="rule"
        ><span class="rule-label">确认密码</span><input
          id="setup-confirm"
          bind:this={inputs.confirm}
          bind:value={confirm}
          oninput={() => edited('confirm')}
          aria-invalid={invalid('confirm')}
          aria-describedby={describedBy('confirm')}
          type={showPassword ? 'text' : 'password'}
          autocomplete="new-password"
          required
          readonly={store.passwordSetupBusy}
        /></label
      >
      <p class="help first-login-help">至少 12 个字符，最多 72 个 UTF-8 字节；可粘贴密码管理器生成的密码。</p>
      <label class="first-login-show"
        ><input bind:checked={showPassword} type="checkbox" disabled={store.passwordSetupBusy} />显示密码</label
      ><button
        type="submit"
        aria-disabled={store.passwordSetupBusy ? 'true' : undefined}
        class="button button-primary button-block">{store.passwordSetupBusy ? '正在保存…' : '保存并进入后台'}</button
      >
    </form>
    <p class="first-login-foot">完成设置前，暂不能管理站点或评论。</p>
  </section>
</main>
