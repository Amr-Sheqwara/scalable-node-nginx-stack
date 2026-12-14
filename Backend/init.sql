-- Initialize database schema

CREATE TABLE IF NOT EXISTS items (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'todo',
    priority VARCHAR(10) NOT NULL DEFAULT 'medium',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Insert sample tasks
INSERT INTO items (name, status, priority)
VALUES
    ('Verify Nginx load balancing across 3 replicas', 'done', 'high'),
    ('Configure Redis distributed rate limiting', 'in_progress', 'high'),
    ('Review PostgreSQL connection pool sizing', 'todo', 'medium');
