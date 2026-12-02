# OpsPulse — GitHub Private Repository & CI/CD Setup Guide

This guide explains how to attach your personal private GitHub repository, create the required `development` and `master` branches, and configure GitHub Actions environments and secrets without reusing any existing credentials.

---

## 1. Initialize Local Git & Push to Your Private Repo

Create an empty **private** repository on your personal GitHub account (do not initialize README/gitignore), then push both primary branches cleanly from your workspace:

```bash
cd /Users/saurabh/Desktop/opsflow-backend

# Verify no sensitive .env secrets or backup dumps will be committed
git init -b development
git add .
git status   # Confirm .env, infra/compose/.env.staging, .env.production, backups/ are NOT listed!
git commit -m "feat: OpsPulse Phases 0-7 complete platform"

# Add your personal repository URL (replace <your-github-username> and <repo>)
git remote add origin git@github.com:<your-github-username>/opspulse.git
git push -u origin development

# Create release branch `master` pointing to verified baseline
git checkout -b master
git push -u origin master
git checkout development
```

---

## 2. Recommended Branch Protection Rulesets (GitHub Settings -> Branches)

Apply protection rulesets on **both** `development` and `master`:

- Require a pull request before merging (no direct pushes to `master`).
- Require status checks to pass before merging:
  - `Lint, Typecheck, Test & Build` (from [`.github/workflows/ci.yml`](file:///Users/saurabh/Desktop/opsflow-backend/.github/workflows/ci.yml))
  - `Container Image Build & Policy Check`
  - `Dependency Review & Vulnerability Audit` (from [`.github/workflows/dependency-review.yml`](file:///Users/saurabh/Desktop/opsflow-backend/.github/workflows/dependency-review.yml))
- Block force pushes and branch deletions.
- On `master`: configure PR flow strictly from `development -> master`.

---

## 3. GitHub Variables & Environment Secrets

Configure in **GitHub Repository Settings -> Secrets and variables -> Actions**:

### Repository Variables (`vars`)
- `OCI_REGISTRY`: OCIR regional endpoint (e.g., `iad.ocir.io`)
- `OCI_NAMESPACE`: Your OCI tenancy object storage/OCIR namespace

### Shared Secrets (`secrets`)
- `OCIR_USERNAME`: `<tenancy-namespace>/<oci-username>` (or `<tenancy-namespace>/oracleidentitycloudservice/<email>`)
- `OCIR_AUTH_TOKEN`: Generated OCI Auth Token (never your console password)
- `OCI_VM_USER`: SSH login user on your Ubuntu OCI VM (e.g., `ubuntu`)
- `OCI_VM_SSH_KEY`: Private SSH key authorized in `~/.ssh/authorized_keys` on the OCI VM

### Environment: `staging` (used by [`deploy-staging.yml`](file:///Users/saurabh/Desktop/opsflow-backend/.github/workflows/deploy-staging.yml))
- Environment Secret `OCI_STAGING_HOST`: Public IP or hostname of your staging OCI VM
- Environment Secret `STAGING_ENV_FILE`: Full contents of your isolated `infra/compose/.env.staging`

### Environment: `production` (used by [`deploy-production.yml`](file:///Users/saurabh/Desktop/opsflow-backend/.github/workflows/deploy-production.yml))
- **Deployment protection rule:** Enable **Required reviewers** (add yourself) so production deploys wait for explicit approval after tests & Trivy image scans pass!
- Environment Secret `OCI_PROD_HOST`: Public IP or hostname of your production OCI VM
- Environment Secret `PRODUCTION_ENV_FILE`: Full contents of your isolated `infra/compose/.env.production` (must contain `DEPLOY_ENVIRONMENT=production`, `SIMULATION_ENABLED=false`, `FAULT_INJECTION_ENABLED=false`)
