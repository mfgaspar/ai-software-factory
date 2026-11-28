import { describe, expect, it } from 'vitest'
import { canDo, refusal, seesWholeRepoAudit, type AccessAction } from '../access'
import type { Me, Role } from '../types'

const person = (repos: Record<string, Role>, admin = false): Me => ({
  id: 'u',
  name: 'Ana',
  email: 'ana@example.com',
  admin,
  kind: 'person',
  repos,
})

const ACTIONS: AccessAction[] = ['view', 'work', 'approve', 'manage_members', 'repo_settings', 'admin']

// What each role may do on its own repo (the server's NEEDS table).
const EXPECTED: Record<Role | 'none', AccessAction[]> = {
  none: ['view'],
  member: ['view', 'work'],
  tech_lead: ['view', 'work', 'approve'],
  superuser: ['view', 'work', 'approve', 'manage_members', 'repo_settings'],
}

describe('seesWholeRepoAudit', () => {
  it('only an Admin or the repo\'s Superuser sees all of its entries', () => {
    expect(seesWholeRepoAudit(person({}, true), 'billing-engine-v2')).toBe(true)
    expect(seesWholeRepoAudit(person({ 'billing-engine-v2': 'superuser' }), 'billing-engine-v2')).toBe(true)
    expect(seesWholeRepoAudit(person({ 'billing-engine-v2': 'tech_lead' }), 'billing-engine-v2')).toBe(false)
    expect(seesWholeRepoAudit(person({ 'payments-api': 'superuser' }), 'billing-engine-v2')).toBe(false)
    expect(seesWholeRepoAudit(null, 'billing-engine-v2')).toBe(false)
  })
})

describe('canDo', () => {
  for (const [role, allowed] of Object.entries(EXPECTED)) {
    it(`${role} on billing-engine-v2`, () => {
      const me = person(role === 'none' ? {} : { 'billing-engine-v2': role as Role })
      for (const action of ACTIONS) {
        expect(canDo(me, action, 'billing-engine-v2').allowed, action).toBe(allowed.includes(action))
      }
    })
  }

  it('a role on one repo gives nothing on another', () => {
    const me = person({ 'payments-api': 'superuser' })
    expect(canDo(me, 'work', 'billing-engine-v2')).toEqual({
      allowed: false,
      reason: 'Changing work needs the Member role on billing-engine-v2',
    })
    // Without a repo: any repo where the role is held, as the server does.
    expect(canDo(me, 'manage_members').allowed).toBe(true)
  })

  it('an Admin may do everything', () => {
    const me = person({}, true)
    for (const action of ACTIONS) expect(canDo(me, action, 'billing-engine-v2')).toEqual({ allowed: true, reason: null })
  })

  it("words refusals as the server does", () => {
    const member = person({ 'billing-engine-v2': 'member' })
    expect(canDo(member, 'approve', 'billing-engine-v2').reason).toBe(
      'Approving needs the Tech lead role on billing-engine-v2',
    )
    expect(canDo(member, 'repo_settings', 'billing-engine-v2').reason).toBe(
      'Changing repo settings needs the Superuser role on billing-engine-v2',
    )
    expect(canDo(member, 'manage_members', 'billing-engine-v2').reason).toBe(
      'Managing members needs the Superuser role on billing-engine-v2',
    )
    expect(canDo(member, 'admin').reason).toBe('This needs the Admin role')
    expect(refusal('approve')).toBe('Approving needs the Tech lead role')
  })

  it('without /me nothing but view is allowed', () => {
    expect(canDo(null, 'view').allowed).toBe(true)
    expect(canDo(null, 'work', 'x').allowed).toBe(false)
  })
})
