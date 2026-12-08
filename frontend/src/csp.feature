Feature: Content Security Policy on every page
  The policy is built per request in proxy.ts. OWASP ZAP rule 10055 found worker-src
  missing (OWASP A02:2025 Security Misconfiguration).

  Scenario Outline: A worker may start only from our own origin or a blob: URL
    Given a visitor opens <page>
    When the response arrives
    Then the policy allows workers only from 'self' and blob:

    Examples:
      | page            |
      | /login          |
      | /privasi        |
      | /admin/creators |

  Scenario: Every response carries a nonce no other response had
    Given a visitor opens /login twice
    When both responses arrive
    Then each policy has a nonce
    And the two nonces differ

  Scenario: Only scripts with the nonce run, and none from eval or inline code
    Given a visitor opens /login in production
    When the response arrives
    Then script-src trusts the nonce with 'strict-dynamic'
    And the policy allows neither 'unsafe-inline' nor 'unsafe-eval'

  Scenario: No other site can frame the page
    Given a visitor opens /login
    When the response arrives
    Then the policy sets frame-ancestors to 'none'
    And X-Frame-Options is DENY
