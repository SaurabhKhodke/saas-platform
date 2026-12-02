# OpsPulse — Database Entity-Relationship Diagram (ERD)

This ER diagram reflects the implemented PostgreSQL schema in [schema.prisma](file:///Users/saurabh/Desktop/opsflow-backend/prisma/schema.prisma) across all 32 foundational tables.

## Design Highlights

- **Primary keys:** UUID (`@db.Uuid`) on every table.
- **Timestamps:** UTC `TIMESTAMPTZ(6)` (`created_at`, `updated_at`, domain event timestamps).
- **Database-level tenant isolation:** Tenant-scoped tables carry `tenant_id` and use composite unique constraints (`(tenant_id, id)` or `(tenant_id, user_id)`) as targets for composite foreign keys. This prevents cross-tenant references in PostgreSQL itself (for example, preventing a ticket in Tenant A from referencing a customer, team, or assignee belonging to Tenant B).
- **Platform vs. Tenant scope:** `users.platform_role_id` grants `PLATFORM` scope roles (such as `PLATFORM_SUPER_ADMIN`), completely separated from `memberships` and `membership_roles` (`TENANT` scope).

## Complete Mermaid ER Diagram

```mermaid
erDiagram
    %% A. Identity and Authentication
    TENANT ||--o{ MEMBERSHIP : "has"
    USER ||--o{ MEMBERSHIP : "joins"
    ROLE ||--o{ USER : "platform_role"
    ROLE ||--o{ ROLE_PERMISSION : "grants"
    PERMISSION ||--o{ ROLE_PERMISSION : "included_in"
    MEMBERSHIP ||--o{ MEMBERSHIP_ROLE : "assigned"
    ROLE ||--o{ MEMBERSHIP_ROLE : "role_type"
    TENANT ||--o{ MEMBERSHIP_ROLE : "scopes"
    USER ||--o{ REFRESH_TOKEN : "owns"
    TENANT ||--o{ REFRESH_TOKEN : "scopes"
    TENANT ||--o{ INVITATION : "issues"
    ROLE ||--o{ INVITATION : "invites_as"
    USER ||--o{ INVITATION : "sends"

    %% B. CRM and Customer Management
    TENANT ||--o{ CUSTOMER : "owns"
    MEMBERSHIP ||--o{ CUSTOMER : "owns_account"
    MEMBERSHIP ||--o| CUSTOMER : "portal_profile"
    TENANT ||--o{ CUSTOMER_TAG : "defines"
    CUSTOMER ||--o{ CUSTOMER_TAG_ASSIGNMENT : "tagged_with"
    CUSTOMER_TAG ||--o{ CUSTOMER_TAG_ASSIGNMENT : "applied_to"
    CUSTOMER ||--o{ CUSTOMER_ACTIVITY : "records"
    USER ||--o{ CUSTOMER_ACTIVITY : "performs"

    %% C. Teams and Support
    TENANT ||--o{ TEAM : "owns"
    TEAM ||--o{ TEAM_MEMBER : "contains"
    MEMBERSHIP ||--o{ TEAM_MEMBER : "participates"
    TENANT ||--o{ SLA_POLICY : "configures"
    TENANT ||--o{ TICKET : "owns"
    CUSTOMER ||--o{ TICKET : "raises"
    TEAM ||--o{ TICKET : "handles"
    MEMBERSHIP ||--o{ TICKET : "assigned_to"
    SLA_POLICY ||--o{ TICKET : "governs"
    USER ||--o{ TICKET : "created_by"
    TICKET ||--o{ TICKET_COMMENT : "contains"
    USER ||--o{ TICKET_COMMENT : "authors"
    TICKET ||--o{ TICKET_EVENT : "emits"
    USER ||--o{ TICKET_EVENT : "triggers"

    %% D. Workflow Automation
    TENANT ||--o{ WORKFLOW : "configures"
    WORKFLOW ||--o{ WORKFLOW_EXECUTION : "executes"
    WORKFLOW_EXECUTION ||--o{ WORKFLOW_EXECUTION_STEP : "runs_step"

    %% E. Notifications
    TENANT ||--o{ NOTIFICATION : "scopes"
    USER ||--o{ NOTIFICATION : "receives"
    NOTIFICATION ||--o{ NOTIFICATION_ATTEMPT : "tracks"

    %% F. Platform and Distributed-Systems Foundation
    TENANT ||--o{ OUTBOX_EVENT : "scopes"
    TENANT ||--o{ INBOX_PROCESSED_MESSAGE : "scopes"
    TENANT ||--o{ IDEMPOTENCY_KEY : "scopes"
    TENANT ||--o{ AUDIT_LOG : "records"
    USER ||--o{ AUDIT_LOG : "actors"
    USER ||--o{ PLATFORM_SETTING : "updates"
    TENANT ||--o{ SIMULATION_RUN : "target_scope"
    USER ||--o{ SIMULATION_RUN : "initiates"
    SIMULATION_RUN ||--o{ SIMULATION_REQUEST : "samples"
    SIMULATION_RUN ||--o{ FAULT_EXPERIMENT_RUN : "correlates"
    USER ||--o{ FAULT_EXPERIMENT_RUN : "initiates"

    TENANT {
        uuid id PK
        string name
        string slug UK
        string domain UK
        enum status
        string plan
        jsonb settings
        timestamptz created_at
        timestamptz updated_at
    }

    USER {
        uuid id PK
        string email UK
        text password_hash
        string first_name
        string last_name
        enum status
        uuid platform_role_id FK
        timestamptz last_login_at
        timestamptz created_at
        timestamptz updated_at
    }

    MEMBERSHIP {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        enum status
        boolean is_default
        timestamptz joined_at
    }

    ROLE {
        uuid id PK
        string code UK
        string name
        enum scope
        boolean is_system
    }

    PERMISSION {
        uuid id PK
        string code UK
        enum scope
        string description
    }

    ROLE_PERMISSION {
        uuid id PK
        uuid role_id FK
        uuid permission_id FK
    }

    MEMBERSHIP_ROLE {
        uuid id PK
        uuid tenant_id FK
        uuid membership_id FK
        uuid role_id FK
    }

    REFRESH_TOKEN {
        uuid id PK
        uuid user_id FK
        uuid tenant_id FK
        uuid family_id
        string token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
        uuid replaced_by_token_id
    }

    INVITATION {
        uuid id PK
        uuid tenant_id FK
        string email
        uuid role_id FK
        uuid invited_by_user_id FK
        string token_hash UK
        enum status
        timestamptz expires_at
    }

    CUSTOMER {
        uuid id PK
        uuid tenant_id FK
        string first_name
        string last_name
        string email
        string phone
        string company
        enum status
        enum source
        uuid owner_user_id FK
        uuid portal_user_id FK
        text notes
        timestamptz archived_at
        timestamptz created_at
        timestamptz updated_at
    }

    CUSTOMER_TAG {
        uuid id PK
        uuid tenant_id FK
        string name
        string color
    }

    CUSTOMER_TAG_ASSIGNMENT {
        uuid id PK
        uuid tenant_id FK
        uuid customer_id FK
        uuid tag_id FK
    }

    CUSTOMER_ACTIVITY {
        uuid id PK
        uuid tenant_id FK
        uuid customer_id FK
        uuid actor_user_id FK
        string activity_type
        string description
        jsonb metadata
        timestamptz occurred_at
    }

    TEAM {
        uuid id PK
        uuid tenant_id FK
        string name
        string description
    }

    TEAM_MEMBER {
        uuid id PK
        uuid tenant_id FK
        uuid team_id FK
        uuid user_id FK
        string role_in_team
    }

    SLA_POLICY {
        uuid id PK
        uuid tenant_id FK
        string name
        enum priority
        int first_response_target_minutes
        int resolution_target_minutes
        boolean business_hours_only
        jsonb business_hours_config
    }

    TICKET {
        uuid id PK
        uuid tenant_id FK
        string ticket_number
        uuid customer_id FK
        string subject
        text description
        enum status
        enum priority
        string category
        uuid team_id FK
        uuid assignee_user_id FK
        uuid created_by_user_id FK
        uuid sla_policy_id FK
        timestamptz due_at
        timestamptz first_response_at
        timestamptz resolved_at
        timestamptz closed_at
    }

    TICKET_COMMENT {
        uuid id PK
        uuid tenant_id FK
        uuid ticket_id FK
        uuid author_user_id FK
        boolean is_internal
        text body
    }

    TICKET_EVENT {
        uuid id PK
        uuid tenant_id FK
        uuid ticket_id FK
        uuid actor_user_id FK
        string event_type
        jsonb from_state
        jsonb to_state
        jsonb metadata
        timestamptz occurred_at
    }

    WORKFLOW {
        uuid id PK
        uuid tenant_id FK
        string name
        string trigger_event
        jsonb conditions
        jsonb actions
        enum status
        int version
    }

    WORKFLOW_EXECUTION {
        uuid id PK
        uuid tenant_id FK
        uuid workflow_id FK
        string trigger_entity_type
        uuid trigger_entity_id
        enum status
        string error_summary
    }

    WORKFLOW_EXECUTION_STEP {
        uuid id PK
        uuid tenant_id FK
        uuid execution_id FK
        int step_order
        string action_type
        enum status
        jsonb input_payload
        jsonb output_payload
    }

    NOTIFICATION {
        uuid id PK
        uuid tenant_id FK
        uuid recipient_user_id FK
        enum channel
        string type
        string subject
        enum status
        int retry_count
        string related_entity_type
        uuid related_entity_id
    }

    NOTIFICATION_ATTEMPT {
        uuid id PK
        uuid tenant_id FK
        uuid notification_id FK
        int attempt_number
        string provider
        enum status
        string error_code
    }

    OUTBOX_EVENT {
        uuid id PK
        uuid tenant_id FK
        string aggregate_type
        uuid aggregate_id
        string event_type
        int event_version
        jsonb payload
        enum status
        jsonb destination_states
        int retry_count
    }

    INBOX_PROCESSED_MESSAGE {
        uuid id PK
        string consumer_name
        string message_id
        uuid event_id
        uuid tenant_id FK
        timestamptz processed_at
    }

    IDEMPOTENCY_KEY {
        uuid id PK
        uuid tenant_id FK
        uuid actor_user_id
        string idempotency_key
        string method
        string path
        string request_hash
        int response_status
        jsonb response_body
        timestamptz expires_at
    }

    AUDIT_LOG {
        uuid id PK
        uuid tenant_id FK
        uuid actor_user_id FK
        string actor_type
        string action
        string resource_type
        string resource_id
        string summary
        jsonb metadata
        string request_id
        timestamptz created_at
    }

    PLATFORM_SETTING {
        uuid id PK
        string key UK
        jsonb value
        string description
        boolean is_sensitive
        uuid updated_by_user_id FK
    }

    SIMULATION_RUN {
        uuid id PK
        uuid tenant_id FK
        uuid initiated_by_user_id FK
        string environment
        string name
        string scenario
        enum status
        enum traffic_profile
        int virtual_users
        int target_rps
        int duration_seconds
        boolean is_seeded_demo
        int attempted_count
        int succeeded_count
        int failed_count
    }

    SIMULATION_REQUEST {
        uuid id PK
        uuid simulation_run_id FK
        uuid tenant_id FK
        string request_id
        string persona
        string scenario_step
        string method
        string route_template
        int status_code
        int duration_ms
        string outcome
        boolean is_seeded_demo
    }

    FAULT_EXPERIMENT_RUN {
        uuid id PK
        string experiment_key
        string name
        string environment
        enum status
        uuid initiated_by_user_id FK
        uuid simulation_run_id FK
        string target_component
        int duration_seconds
        int max_duration_seconds
        boolean is_seeded_demo
    }
```
