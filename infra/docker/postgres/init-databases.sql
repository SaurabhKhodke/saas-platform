-- Ensure an isolated test database exists alongside the development database.
SELECT 'CREATE DATABASE opspulse_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'opspulse_test')\gexec
