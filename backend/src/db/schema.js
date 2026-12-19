// ══════════════════════════════════════════════════════
// SCHEMA — the single description of every table, column and index.
//
// It is DATA, not code: migrations.js reads it, compares it with what the
// database actually has (via information_schema) and issues only the DDL that
// is missing. That is why a warm restart costs three metadata queries instead
// of sixty ALTERs that all fail with "duplicate column".
// ══════════════════════════════════════════════════════

// Order matters only in that tables are created before their columns/indexes.
const TABLES = [
  ['users', `CREATE TABLE users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    notification_email VARCHAR(255) DEFAULT '',
    password VARCHAR(255) NOT NULL,
    role ENUM('admin','hod','pc','user') DEFAULT 'user',
    user_role ENUM('admin','hod','pc','user') DEFAULT NULL,
    phone VARCHAR(50) DEFAULT NULL,
    department VARCHAR(255) DEFAULT '',
    week_off VARCHAR(50) DEFAULT '',
    extra_off TEXT,
    exclude_from_reminder TINYINT(1) DEFAULT 0,
    profile_image LONGTEXT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Pages an Admin has handed to one person on top of what their role gives
  // them. A row per (user, page); no row means the role decides, as before.
  // Deliberately no foreign key: deleting a user removes their rows in the
  // route, and a stray row for a missing user opens nothing.
  ['user_page_access', `CREATE TABLE user_page_access (
    user_id INT NOT NULL,
    page_key VARCHAR(40) NOT NULL,
    granted_by INT DEFAULT NULL,
    granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, page_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // HR employee master (Phase 1). One record per employee. user_id links it to
  // the login account when there is one, but is nullable so non-login staff
  // (interns, field, ex-employees) can still be recorded. Admin-only data —
  // holds PII (Aadhaar/PAN/bank) and salary.
  ['hr_employees', `CREATE TABLE hr_employees (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT DEFAULT NULL,
    employee_code VARCHAR(60) DEFAULT NULL,
    full_name VARCHAR(200) NOT NULL,
    gender ENUM('male','female','other') DEFAULT NULL,
    dob DATE DEFAULT NULL,
    blood_group VARCHAR(10) DEFAULT NULL,
    marital_status VARCHAR(20) DEFAULT NULL,
    personal_email VARCHAR(160) DEFAULT NULL,
    personal_phone VARCHAR(40) DEFAULT NULL,
    current_address VARCHAR(500) DEFAULT NULL,
    permanent_address VARCHAR(500) DEFAULT NULL,
    emergency_contact_name VARCHAR(160) DEFAULT NULL,
    emergency_contact_phone VARCHAR(40) DEFAULT NULL,
    emergency_contact_relation VARCHAR(60) DEFAULT NULL,
    designation VARCHAR(160) DEFAULT NULL,
    department VARCHAR(160) DEFAULT NULL,
    joining_date DATE DEFAULT NULL,
    employment_type VARCHAR(40) DEFAULT NULL,
    employment_status VARCHAR(40) NOT NULL DEFAULT 'Active',
    reporting_manager VARCHAR(160) DEFAULT NULL,
    work_location VARCHAR(160) DEFAULT NULL,
    exit_date DATE DEFAULT NULL,
    pan VARCHAR(20) DEFAULT NULL,
    aadhaar VARCHAR(20) DEFAULT NULL,
    uan VARCHAR(30) DEFAULT NULL,
    pf_number VARCHAR(40) DEFAULT NULL,
    esic_number VARCHAR(40) DEFAULT NULL,
    bank_name VARCHAR(120) DEFAULT NULL,
    bank_account VARCHAR(40) DEFAULT NULL,
    bank_ifsc VARCHAR(20) DEFAULT NULL,
    bank_holder_name VARCHAR(160) DEFAULT NULL,
    ctc DECIMAL(12,2) DEFAULT NULL,
    monthly_salary DECIMAL(12,2) DEFAULT NULL,
    official_email VARCHAR(160) DEFAULT NULL,
    kra TEXT DEFAULT NULL,
    offer_letter_date VARCHAR(120) DEFAULT NULL,
    probation_end_date DATE DEFAULT NULL,
    confirmation_date DATE DEFAULT NULL,
    appointment_nda_status VARCHAR(120) DEFAULT NULL,
    code_of_conduct_status VARCHAR(120) DEFAULT NULL,
    policy_handbook_status VARCHAR(120) DEFAULT NULL,
    bg_verification_status VARCHAR(120) DEFAULT NULL,
    record_log TEXT DEFAULT NULL,
    performance_remarks TEXT DEFAULT NULL,
    notes TEXT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Created before the task tables because both carry a client_id.
  ['clients', `CREATE TABLE clients (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL UNIQUE,
    handler_id INT DEFAULT NULL,
    logo_url LONGTEXT DEFAULT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['delegation_tasks', `CREATE TABLE delegation_tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    description TEXT NOT NULL,
    assigned_to INT NOT NULL,
    assigned_by INT NOT NULL,
    due_date DATE,
    status ENUM('pending','completed','revised') DEFAULT 'pending',
    priority ENUM('low','medium','high') DEFAULT 'low',
    approval ENUM('yes','no') DEFAULT 'no',
    waiting_approval TINYINT(1) DEFAULT 0,
    approver_id INT DEFAULT NULL,
    remarks TEXT DEFAULT NULL,
    revise_reason TEXT,
    client_id INT DEFAULT NULL,
    url VARCHAR(2048) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // A task done in steps by different people, in order (services/taskChain.js).
  // The steps are delegation_tasks rows carrying chain_id and chain_step.
  ['task_chains', `CREATE TABLE task_chains (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(500) NOT NULL,
    created_by INT NOT NULL,
    client_id INT DEFAULT NULL,
    priority VARCHAR(10) NOT NULL DEFAULT 'low',
    status VARCHAR(10) NOT NULL DEFAULT 'running',
    steps INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    done_at DATETIME DEFAULT NULL,
    KEY idx_task_chains_by (created_by)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['checklist_tasks', `CREATE TABLE checklist_tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    description TEXT NOT NULL,
    assigned_to INT NOT NULL,
    assigned_by INT NOT NULL,
    due_date DATE,
    end_date DATE DEFAULT NULL,
    frequency VARCHAR(20) DEFAULT NULL,
    status ENUM('pending','completed') DEFAULT 'pending',
    priority ENUM('low','medium','high') DEFAULT 'low',
    remarks TEXT DEFAULT NULL,
    revise_reason TEXT,
    client_id INT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['daily_tasks', `CREATE TABLE daily_tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    entry_date DATE NOT NULL,
    client_name VARCHAR(255) NOT NULL,
    department VARCHAR(255) DEFAULT '',
    description TEXT NOT NULL,
    duration_min INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['task_approvals', `CREATE TABLE task_approvals (
    id INT AUTO_INCREMENT PRIMARY KEY,
    task_id INT NOT NULL,
    task_type VARCHAR(20) NOT NULL,
    requested_by INT NOT NULL,
    requested_to INT NOT NULL,
    action_type VARCHAR(50) DEFAULT NULL,
    status ENUM('pending','approved','rejected') DEFAULT 'pending',
    note TEXT DEFAULT NULL,
    new_date DATE DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['task_comments', `CREATE TABLE task_comments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    task_id INT NOT NULL,
    task_type VARCHAR(20) NOT NULL,
    user_id INT NOT NULL,
    comment TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['task_transfers', `CREATE TABLE task_transfers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    task_id INT NOT NULL,
    task_type VARCHAR(20) NOT NULL,
    from_user INT NOT NULL,
    to_user INT NOT NULL,
    requested_by INT NOT NULL,
    status ENUM('pending','approved','rejected') DEFAULT 'pending',
    note TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // The UNIQUE (log_date, kind) key lets only one instance run the daily job.
  ['whatsapp_reminder_log', `CREATE TABLE whatsapp_reminder_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    log_date DATE NOT NULL,
    kind VARCHAR(40) NOT NULL,
    status VARCHAR(20) DEFAULT 'running',
    sent INT DEFAULT 0,
    failed INT DEFAULT 0,
    note VARCHAR(500) DEFAULT NULL,
    started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMP NULL DEFAULT NULL,
    UNIQUE KEY uniq_day_kind (log_date, kind)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['fms_sheets', `CREATE TABLE fms_sheets (
    id INT AUTO_INCREMENT PRIMARY KEY,
    fms_name VARCHAR(255) DEFAULT '',
    sheet_name VARCHAR(255) NOT NULL,
    sheet_id VARCHAR(255) NOT NULL,
    header_row INT DEFAULT 1,
    total_steps INT DEFAULT 0,
    created_by INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['fms_steps', `CREATE TABLE fms_steps (
    id INT AUTO_INCREMENT PRIMARY KEY,
    fms_id INT NOT NULL,
    step_order INT NOT NULL,
    step_name VARCHAR(255) NOT NULL,
    plan_col VARCHAR(10) DEFAULT '',
    actual_col VARCHAR(10) DEFAULT '',
    extra_input VARCHAR(10) DEFAULT 'no',
    extra_col VARCHAR(10) DEFAULT '',
    show_cols TEXT,
    delay_reason_col VARCHAR(10) DEFAULT '',
    doer_name_col VARCHAR(10) DEFAULT '',
    complete_col VARCHAR(10) DEFAULT '',
    header_map TEXT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['fms_step_doers', `CREATE TABLE fms_step_doers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    step_id INT NOT NULL,
    user_id INT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['fms_extra_rows', `CREATE TABLE fms_extra_rows (
    id INT AUTO_INCREMENT PRIMARY KEY,
    step_id INT NOT NULL,
    row_label VARCHAR(255) DEFAULT '',
    col_letter VARCHAR(10) DEFAULT '',
    field_type VARCHAR(20) DEFAULT 'text',
    dropdown_options TEXT,
    required TINYINT(1) DEFAULT 1,
    header_name VARCHAR(255) DEFAULT '',
    header_occ INT DEFAULT 0
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['week_plans', `CREATE TABLE week_plans (
    id INT AUTO_INCREMENT PRIMARY KEY,
    employee_id INT NOT NULL,
    hod_id INT,
    start_date DATE NOT NULL,
    target_count INT DEFAULT 0,
    improvement_pct DECIMAL(5,2) DEFAULT 0,
    user_committed_score DECIMAL(5,1) DEFAULT NULL,
    user_committed_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_emp_week (employee_id, start_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['holidays', `CREATE TABLE holidays (
    id INT AUTO_INCREMENT PRIMARY KEY,
    holiday_date DATE NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    created_by INT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // ── Recruitment ────────────────────────────────────
  // The hiring pipeline: people being interviewed, not people employed. The
  // hr_employees table above is the other half — someone who joins moves from
  // here to there. Modelled on the same pipeline in the e-marketing project,
  // with one deliberate difference: that one reaches candidates over WhatsApp
  // and keys off a phone number, this one emails them, so email is the contact
  // that matters and phone is only kept for the record.
  ['hrm_candidates', `CREATE TABLE hrm_candidates (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(50) DEFAULT '',
    profile_position VARCHAR(255) DEFAULT '',
    -- Who is taking the interview, typed in when the interview is booked.
    -- They get their own letter, with the candidate's phone and the notes.
    interviewer_email VARCHAR(255) DEFAULT '',
    interview_date DATE DEFAULT NULL,
    interview_time VARCHAR(20) DEFAULT '',
    status ENUM('Scheduled','Rescheduled','Selected','Onboarding','Rejected','Offer Sent','Applied') DEFAULT 'Scheduled',
    reschedule_date DATE DEFAULT NULL,
    reschedule_time VARCHAR(20) DEFAULT '',
    reschedule_reason TEXT,
    joining_date DATE DEFAULT NULL,
    salary VARCHAR(100) DEFAULT '',
    notes TEXT,
    created_by INT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Every mail the portal sends, and why it failed when it did. Mail goes
  // missing quietly — a wrong address, SMTP refusing, credentials expired — and
  // without a record the first anybody hears of it is a candidate who never
  // turned up.
  // What went on a candidate's offer letter. Kept because the letter is
  // regenerated on every send - a re-send after a typo has to produce the same
  // document, not today's guess at it - and because the last one answers what
  // the next one should start filled in with.
  //
  // The signatory is stored per offer rather than in a settings screen: it is
  // whoever signed that letter, which is a fact about the letter, and the form
  // pre-fills from the most recent one so nobody types it twice.
  ['hrm_offers', `CREATE TABLE hrm_offers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    candidate_id INT NOT NULL,
    department VARCHAR(255) DEFAULT '',
    location VARCHAR(255) DEFAULT '',
    offer_date DATE DEFAULT NULL,
    joining_date DATE DEFAULT NULL,
    valid_till DATE DEFAULT NULL,
    address1 VARCHAR(500) DEFAULT '',
    address2 VARCHAR(500) DEFAULT '',
    signatory_name VARCHAR(255) DEFAULT '',
    signatory_designation VARCHAR(255) DEFAULT '',
    signatory_email VARCHAR(255) DEFAULT '',
    signatory_phone VARCHAR(50) DEFAULT '',
    -- Who else was copied in. Kept so a re-send goes to the same people, and
    -- deliberately NOT inherited by the next candidate's letter: who sees an
    -- offer is a decision about that offer.
    cc_emails VARCHAR(1000) DEFAULT '',
    -- The letterhead the page is written under. Stored per offer so an old
    -- letter can be reproduced exactly, even after the office moves.
    company_name VARCHAR(255) DEFAULT '',
    company_address1 VARCHAR(500) DEFAULT '',
    company_address2 VARCHAR(500) DEFAULT '',
    sent_at TIMESTAMP NULL DEFAULT NULL,
    sent_by INT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_hrm_offer_candidate (candidate_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // The documents themselves, bytes and all.
  //
  // They were on disk once, which is the better place for a file - until you
  // remember this deploys to Vercel, where the filesystem is read-only apart
  // from /tmp and /tmp does not survive the request that wrote it. A scan that
  // vanishes the moment the candidate submits it is worse than a fat row.
  //
  // Kept in their own table rather than as columns on hrm_joining_details, so
  // reading somebody's address does not drag a megabyte of PDF along with it.
  ['hrm_joining_files', `CREATE TABLE hrm_joining_files (
    id INT AUTO_INCREMENT PRIMARY KEY,
    candidate_id INT NOT NULL,
    -- resume_file, aadhaar_file, aadhaar_file_2, pan_file, pan_file_2
    field VARCHAR(32) NOT NULL,
    file_name VARCHAR(255) DEFAULT '',
    mime VARCHAR(100) DEFAULT '',
    bytes INT DEFAULT 0,
    content LONGBLOB,
    uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- One document per slot: uploading again replaces it.
    UNIQUE KEY uniq_hrm_join_file (candidate_id, field)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Influencers the marketing team is working with, and how far each one has
  // got: approved, messaged, shipped, received, posted.
  //
  // The client's team fills this in the app and the same row is written to
  // their Google Sheet, which is where they read it. sheet_row remembers which
  // line of that sheet a record owns, so an update rewrites its own line
  // rather than appending a second copy of the same influencer.
  //
  // The three dates arrive days apart - one on shipping, one when it lands,
  // one when the post goes up - so a row is created early and finished later.
  // That is why this is a record with edits, not a form that is submitted.
  // Bunai B2B - the wholesale order book, kept by hand. The online orders in
  // vin_orders come from Vinculum and nobody types them; these are the ones
  // sold party to party, so a person enters each and edits it as the money
  // arrives and the goods move.
  //
  // Money is DECIMAL, never FLOAT: a rupee that cannot be stored exactly is a
  // balance that never quite reaches zero.
  //
  // total_order_value is stored rather than always recomputed from pieces x
  // rate, because a negotiated price is a fact about the order that the two
  // multiplied together cannot express. balance_amount is stored for the same
  // reason the sheet has a column for it - it is written out to that sheet.
  ['b2b_orders', `CREATE TABLE b2b_orders (
    id INT AUTO_INCREMENT PRIMARY KEY,
    party_name VARCHAR(255) NOT NULL,
    contact_person VARCHAR(255) DEFAULT '',
    email VARCHAR(255) DEFAULT '',
    phone VARCHAR(50) DEFAULT '',
    city VARCHAR(160) DEFAULT '',
    what_was_sold VARCHAR(1000) DEFAULT '',
    pieces INT DEFAULT NULL,
    rate_per_piece DECIMAL(12,2) DEFAULT NULL,
    total_order_value DECIMAL(14,2) DEFAULT NULL,
    payment_status VARCHAR(20) DEFAULT '',
    amount_received DECIMAL(14,2) DEFAULT NULL,
    balance_amount DECIMAL(14,2) DEFAULT NULL,
    order_date DATE DEFAULT NULL,
    dispatch_date DATE DEFAULT NULL,
    delivery_date DATE DEFAULT NULL,
    order_status VARCHAR(20) DEFAULT '',
    remarks VARCHAR(1000) DEFAULT '',
    -- Which line of the Google Sheet this order owns, so an edit rewrites that
    -- line instead of leaving a second copy of the same order underneath.
    sheet_row INT DEFAULT NULL,
    created_by INT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // One line per SKU of a B2B order. The order's pieces and value are the sum
  // of these when it has any; an order typed before lines existed keeps its
  // free-text "what was sold" and has none.
  //
  // The discount is either a percentage of the line or a fixed rupee amount
  // off the line, as typed; amount is what is left, worked out by the API.
  ['b2b_order_lines', `CREATE TABLE b2b_order_lines (
    id INT AUTO_INCREMENT PRIMARY KEY,
    order_id INT NOT NULL,
    position INT NOT NULL DEFAULT 0,
    sku VARCHAR(160) NOT NULL,
    qty INT NOT NULL DEFAULT 1,
    price DECIMAL(12,2) NULL,
    disc_type VARCHAR(4) NOT NULL DEFAULT 'pct',
    disc_value DECIMAL(12,2) NULL,
    amount DECIMAL(14,2) NULL,
    KEY idx_b2b_lines_order (order_id, position),
    KEY idx_b2b_lines_sku (sku)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['influencers', `CREATE TABLE influencers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    profile_link VARCHAR(500) DEFAULT '',
    status VARCHAR(40) DEFAULT '',
    message_sent_on DATE DEFAULT NULL,
    project VARCHAR(40) DEFAULT '',
    collaboration_type VARCHAR(40) DEFAULT '',
    outfit VARCHAR(1000) DEFAULT '',
    shipping_address VARCHAR(1000) DEFAULT '',
    email VARCHAR(255) DEFAULT '',
    phone VARCHAR(50) DEFAULT '',
    shipped_on DATE DEFAULT NULL,
    received_on DATE DEFAULT NULL,
    post_date DATE DEFAULT NULL,
    remark VARCHAR(2000) DEFAULT '',
    -- Which line of the Google Sheet this row owns. Null until the sheet is
    -- configured, or when a write to it failed - the record is kept either way.
    sheet_row INT DEFAULT NULL,
    created_by INT DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // What a selected candidate fills in before they join: who they are, who to
  // call if something happens, where they live, and the documents payroll and
  // the office need on day one. One row per candidate - the form can be sent
  // again and re-submitted, and the second answer replaces the first rather
  // than piling up beside it.
  //
  // The documents themselves are files on disk; only their names are here. A
  // scan of somebody's Aadhaar does not belong in a database row that gets
  // dumped into a backup by accident.
  ['hrm_joining_details', `CREATE TABLE hrm_joining_details (
    id INT AUTO_INCREMENT PRIMARY KEY,
    candidate_id INT NOT NULL,
    full_name VARCHAR(255) DEFAULT '',
    emp_mobile VARCHAR(20) DEFAULT '',
    email VARCHAR(255) DEFAULT '',
    dob DATE DEFAULT NULL,
    -- Two people to reach, and the relation is free text because the form's
    -- list has an "Other" the candidate types into (Uncle, Brother, ...).
    guardian1_name VARCHAR(255) DEFAULT '',
    guardian1_relation VARCHAR(100) DEFAULT '',
    guardian1_mobile VARCHAR(20) DEFAULT '',
    guardian2_name VARCHAR(255) DEFAULT '',
    guardian2_relation VARCHAR(100) DEFAULT '',
    guardian2_mobile VARCHAR(20) DEFAULT '',
    street VARCHAR(500) DEFAULT '',
    city VARCHAR(255) DEFAULT '',
    state VARCHAR(255) DEFAULT '',
    pincode VARCHAR(20) DEFAULT '',
    aadhaar_no VARCHAR(20) DEFAULT '',
    pan_no VARCHAR(20) DEFAULT '',
    -- Aadhaar and PAN are each one PDF or two photos, front and back.
    resume_file VARCHAR(255) DEFAULT '',
    aadhaar_file VARCHAR(255) DEFAULT '',
    aadhaar_file_2 VARCHAR(255) DEFAULT '',
    pan_file VARCHAR(255) DEFAULT '',
    pan_file_2 VARCHAR(255) DEFAULT '',
    submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_hrm_joining_candidate (candidate_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['hrm_message_log', `CREATE TABLE hrm_message_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    candidate_id INT DEFAULT NULL,
    candidate_name VARCHAR(255) DEFAULT '',
    email VARCHAR(255) DEFAULT '',
    action VARCHAR(255) DEFAULT '',
    subject VARCHAR(500) DEFAULT '',
    status ENUM('Sent','Failed') DEFAULT 'Failed',
    error_detail TEXT,
    retry_count INT DEFAULT 0,
    last_retry_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['leave_requests', `CREATE TABLE leave_requests (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    leave_type ENUM('full_day','half_day','work_from_home','extra_working','early_leaving') NOT NULL,
    from_date DATE NOT NULL,
    to_date DATE NOT NULL,
    dates_json TEXT DEFAULT NULL,
    reason TEXT NOT NULL,
    status ENUM('pending','approved','rejected') DEFAULT 'pending',
    approver_id INT DEFAULT NULL,
    approver_note TEXT DEFAULT NULL,
    decided_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // ── INVENTORY — company equipment and who is holding it ──
  // Two tables, not one. The item is a thing the company owns and keeps owning;
  // an assignment is one spell of somebody holding it. Keeping the spells as
  // their own rows is what lets the register answer "who had this laptop last
  // year" — a `holder` column on the item would only ever know about today.
  ['inventory_items', `CREATE TABLE inventory_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(30) NOT NULL,
    brand VARCHAR(255) DEFAULT '',
    model VARCHAR(255) DEFAULT '',
    serial_number VARCHAR(255) DEFAULT '',
    photo LONGTEXT DEFAULT NULL,
    item_condition VARCHAR(20) DEFAULT 'good',
    status VARCHAR(20) DEFAULT 'available',
    notes TEXT,
    created_by INT DEFAULT NULL,
    is_deleted TINYINT(1) NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // One spell of somebody holding an item. Closed by a return rather than
  // deleted, so the register keeps the history of who held what.
  ['inventory_assignments', `CREATE TABLE inventory_assignments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    item_id INT NOT NULL,
    user_id INT NOT NULL,
    assigned_by INT NOT NULL,
    assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    returned_at DATETIME DEFAULT NULL,
    handover_status VARCHAR(20) DEFAULT 'active',
    handover_notes TEXT,
    return_reason VARCHAR(20) DEFAULT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Vinculum's own words, kept verbatim, one row per order.
  //
  // This used to be a column on vin_orders itself, where it was 88% of the
  // table: 2.7 KB of JSON on every row, beside the dozen small columns the
  // Sales page actually reads. Every count, every revenue sum and every channel
  // breakdown dragged all of it through memory to reach an order_amount.
  //
  // It is read in exactly one place - the detail panel for a single order - so
  // it belongs where a single order can fetch it and nothing else has to step
  // over it. vin_orders drops from 23.5 MB to about 3 MB by moving it here.
  ['vin_orders_raw', `CREATE TABLE vin_orders_raw (
    order_id  VARCHAR(60) NOT NULL PRIMARY KEY,
    raw_json  LONGTEXT NULL,
    synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // The same arrangement for returns, where the payload was 85% of the table.
  ['vin_returns_raw', `CREATE TABLE vin_returns_raw (
    return_no VARCHAR(60) NOT NULL PRIMARY KEY,
    raw_json  LONGTEXT NULL,
    synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],


  // ── Unicommerce (uni_*) ──
  // Yeh definitions sync scripts se hu-ba-hu hain. Dono jagah isliye hain
  // ki ims_* views in par bani hain aur views migration ke waqt banti hain —
  // us waqt tak sync chala ho, yeh zaroori nahi. Pehli deploy par table na
  // milne se view toot jaati thi aur page "not set up yet" dikhata tha,
  // jabki data mojood hota tha. Khaali table se view banti hai aur page
  // khaali dikhata hai — jo sach hai, aur galti nahi.
  ['uni_items', `CREATE TABLE uni_items (
      sku            VARCHAR(120) NOT NULL PRIMARY KEY,
      name           VARCHAR(500) NULL,
      category_code  VARCHAR(120) NULL,
      category_name  VARCHAR(255) NULL,
      brand          VARCHAR(120) NULL,
      color          VARCHAR(120) NULL,
      size           VARCHAR(60)  NULL,
      price          DECIMAL(12,2) NULL,
      base_price     DECIMAL(12,2) NULL,
      hsn_code       VARCHAR(40)  NULL,
      gst_tax_type   VARCHAR(40)  NULL,
      ean            VARCHAR(80)  NULL,
      weight         DECIMAL(12,3) NULL,
      enabled        TINYINT(1) NOT NULL DEFAULT 1,
      synced_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_uni_items_cat (category_code)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_inventory', `CREATE TABLE uni_inventory (
      sku            VARCHAR(120) NOT NULL,
      facility       VARCHAR(80)  NOT NULL,
      inventory      INT NOT NULL DEFAULT 0,
      open_sale      INT NOT NULL DEFAULT 0,
      open_purchase  INT NOT NULL DEFAULT 0,
      blocked        INT NOT NULL DEFAULT 0,
      bad_inventory  INT NOT NULL DEFAULT 0,
      putaway_pending INT NOT NULL DEFAULT 0,
      pending_transfer INT NOT NULL DEFAULT 0,
      synced_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (sku, facility),
      KEY idx_uni_inv_qty (inventory),
      KEY idx_uni_inv_fac (facility)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_inventory_daily', `CREATE TABLE uni_inventory_daily (
      day        DATE NOT NULL,
      sku        VARCHAR(120) NOT NULL,
      facility   VARCHAR(80)  NOT NULL,
      inventory  INT NOT NULL DEFAULT 0,
      PRIMARY KEY (day, sku, facility),
      KEY idx_uni_invd_day (day)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_sync_log', `CREATE TABLE uni_sync_log (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      kind       VARCHAR(30) NOT NULL,
      started_at DATETIME NOT NULL,
      ended_at   DATETIME NULL,
      rows_seen  INT NOT NULL DEFAULT 0,
      ok         TINYINT(1) NOT NULL DEFAULT 0,
      error      TEXT NULL,
      KEY idx_uni_log_kind (kind, started_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_orders', `CREATE TABLE uni_orders (
      code              VARCHAR(120) NOT NULL PRIMARY KEY,
      display_code      VARCHAR(120) NULL,
      channel           VARCHAR(80)  NULL,
      source            VARCHAR(80)  NULL,
      status            VARCHAR(60)  NULL,
      order_category    VARCHAR(60)  NULL,
      order_date        DATETIME NULL,
      created_at_uni    DATETIME NULL,
      updated_at_uni    DATETIME NULL,
      fulfillment_tat   DATETIME NULL,
      cod               TINYINT(1) NOT NULL DEFAULT 0,
      currency          VARCHAR(10)  NULL,
      priority          VARCHAR(40)  NULL,
      customer_code     VARCHAR(120) NULL,
      customer_name     VARCHAR(255) NULL,
      customer_gstin    VARCHAR(40)  NULL,
      notification_email VARCHAR(255) NULL,
      notification_mobile VARCHAR(60) NULL,
      ship_address      VARCHAR(500) NULL,
      ship_city         VARCHAR(120) NULL,
      ship_state        VARCHAR(120) NULL,
      ship_pincode      VARCHAR(20)  NULL,
      ship_country      VARCHAR(80)  NULL,
      facility          VARCHAR(80)  NULL,
      item_count        INT NOT NULL DEFAULT 0,
      order_amount      DECIMAL(14,2) NULL,
      total_discount    DECIMAL(14,2) NULL,
      shipping_charges  DECIMAL(14,2) NULL,
      synced_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_uni_ord_date (order_date),
      KEY idx_uni_ord_status (status),
      KEY idx_uni_ord_channel (channel),
      KEY idx_uni_ord_facility (facility)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_order_items', `CREATE TABLE uni_order_items (
      code            VARCHAR(120) NOT NULL PRIMARY KEY,
      order_code      VARCHAR(120) NOT NULL,
      sku             VARCHAR(120) NULL,
      seller_sku      VARCHAR(120) NULL,
      item_name       VARCHAR(500) NULL,
      status          VARCHAR(60)  NULL,
      facility        VARCHAR(80)  NULL,
      selling_price   DECIMAL(12,2) NULL,
      total_price     DECIMAL(12,2) NULL,
      discount        DECIMAL(12,2) NULL,
      shipping_charges DECIMAL(12,2) NULL,
      max_retail_price DECIMAL(12,2) NULL,
      tax_percentage  DECIMAL(8,3) NULL,
      total_gst       DECIMAL(12,2) NULL,
      hsn_code        VARCHAR(40)  NULL,
      color           VARCHAR(120) NULL,
      size            VARCHAR(60)  NULL,
      brand           VARCHAR(120) NULL,
      shipping_package VARCHAR(120) NULL,
      cancellation_reason VARCHAR(255) NULL,
      created_at_uni  DATETIME NULL,
      updated_at_uni  DATETIME NULL,
      KEY idx_uni_oi_order (order_code),
      KEY idx_uni_oi_sku (sku),
      KEY idx_uni_oi_status (status)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_shipments', `CREATE TABLE uni_shipments (
      code             VARCHAR(120) NOT NULL PRIMARY KEY,
      order_code       VARCHAR(120) NOT NULL,
      channel_shipment VARCHAR(120) NULL,
      status           VARCHAR(60)  NULL,
      courier          VARCHAR(160) NULL,
      shipping_provider VARCHAR(160) NULL,
      shipping_method  VARCHAR(120) NULL,
      tracking_number  VARCHAR(160) NULL,
      tracking_status  VARCHAR(80)  NULL,
      courier_status   VARCHAR(120) NULL,
      invoice_code     VARCHAR(120) NULL,
      invoice_date     DATETIME NULL,
      dispatched_at    DATETIME NULL,
      delivered_at     DATETIME NULL,
      city             VARCHAR(120) NULL,
      no_of_items      INT NULL,
      collectable_amount DECIMAL(14,2) NULL,
      collected_amount DECIMAL(14,2) NULL,
      actual_weight    DECIMAL(12,3) NULL,
      created_at_uni   DATETIME NULL,
      updated_at_uni   DATETIME NULL,
      KEY idx_uni_shp_order (order_code),
      KEY idx_uni_shp_tracking (tracking_number),
      KEY idx_uni_shp_status (status)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_order_sync_log', `CREATE TABLE uni_order_sync_log (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      started_at  DATETIME NOT NULL,
      ended_at    DATETIME NULL,
      from_date   VARCHAR(40) NULL,
      to_date     VARCHAR(40) NULL,
      date_type   VARCHAR(20) NULL,
      orders_seen INT NOT NULL DEFAULT 0,
      orders_new  INT NULL,
      ok          TINYINT(1) NOT NULL DEFAULT 0,
      error       TEXT NULL,
      KEY idx_uni_ols (started_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_returns', `CREATE TABLE uni_returns (
      code              VARCHAR(120) NOT NULL PRIMARY KEY,
      return_type       VARCHAR(20)  NULL,
      status            VARCHAR(60)  NULL,
      facility          VARCHAR(80)  NULL,
      channel           VARCHAR(80)  NULL,
      order_code        VARCHAR(120) NULL,
      shipment_code     VARCHAR(120) NULL,
      reverse_pickup    VARCHAR(120) NULL,
      challan_no        VARCHAR(120) NULL,
      challan_date      DATETIME NULL,
      return_date       DATETIME NULL,
      channel_return_date DATETIME NULL,
      delivery_date     DATETIME NULL,
      received_date     DATETIME NULL,
      completed_date    DATETIME NULL,
      tracking_number   VARCHAR(160) NULL,
      courier           VARCHAR(160) NULL,
      shipping_provider VARCHAR(160) NULL,
      rto_tracking      VARCHAR(160) NULL,
      rto_courier       VARCHAR(160) NULL,
      rto_reason        VARCHAR(255) NULL,
      invoice_code      VARCHAR(120) NULL,
      putaway_code      VARCHAR(120) NULL,
      customer_name     VARCHAR(255) NULL,
      customer_phone    VARCHAR(60)  NULL,
      customer_city     VARCHAR(120) NULL,
      customer_state    VARCHAR(120) NULL,
      customer_pincode  VARCHAR(20)  NULL,
      -- Documented payload mein koi rakam nahi hai. Column rakha hai taaki
      -- jab source mile to bharne ke liye jagah ho; tab tak NULL.
      return_amount     DECIMAL(14,2) NULL,
      total_lines       INT NOT NULL DEFAULT 0,
      created_at_uni    DATETIME NULL,
      updated_at_uni    DATETIME NULL,
      synced_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_uni_ret_date (return_date),
      KEY idx_uni_ret_type (return_type),
      KEY idx_uni_ret_status (status),
      KEY idx_uni_ret_order (order_code)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_return_items', `CREATE TABLE uni_return_items (
      return_code       VARCHAR(120) NOT NULL,
      sale_order_item   VARCHAR(120) NOT NULL,
      sku               VARCHAR(120) NULL,
      item_name         VARCHAR(500) NULL,
      item_status       VARCHAR(60)  NULL,
      order_code        VARCHAR(120) NULL,
      shipment_code     VARCHAR(120) NULL,
      facility          VARCHAR(80)  NULL,
      inventory_type    VARCHAR(60)  NULL,
      return_reason     VARCHAR(500) NULL,
      qc_comment        VARCHAR(500) NULL,
      remarks           VARCHAR(500) NULL,
      courier_status    VARCHAR(120) NULL,
      tracking_status   VARCHAR(120) NULL,
      PRIMARY KEY (return_code, sale_order_item),
      KEY idx_uni_ri_sku (sku),
      KEY idx_uni_ri_order (order_code)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['uni_return_sync_log', `CREATE TABLE uni_return_sync_log (
      id           INT AUTO_INCREMENT PRIMARY KEY,
      started_at   DATETIME NOT NULL,
      ended_at     DATETIME NULL,
      from_date    VARCHAR(40) NULL,
      to_date      VARCHAR(40) NULL,
      returns_seen INT NOT NULL DEFAULT 0,
      ok           TINYINT(1) NOT NULL DEFAULT 0,
      error        TEXT NULL,
      KEY idx_uni_rls (started_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // ── PMS — production management ─────────────────────
  // pms_steps is the workflow template (editable in PMS → Settings). Every
  // order copies it into pms_order_steps when it is created, so editing the
  // template later never rewrites an order already on the floor. All PMS
  // DATETIMEs are IST wall-clock, written as strings by pms.routes.js.
  ['pms_steps', `CREATE TABLE pms_steps (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      step_no       INT NOT NULL,
      name          VARCHAR(160) NOT NULL,
      doer_label    VARCHAR(160) DEFAULT '',
      default_user_id INT DEFAULT NULL,
      tat_days      DECIMAL(5,1) NOT NULL DEFAULT 1,
      condition_key VARCHAR(40) DEFAULT NULL,
      fill_label    VARCHAR(160) DEFAULT '',
      uses_vendor   TINYINT(1) NOT NULL DEFAULT 0,
      active        TINYINT(1) NOT NULL DEFAULT 1,
      KEY idx_pms_steps_no (step_no)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['pms_vendors', `CREATE TABLE pms_vendors (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      name       VARCHAR(200) NOT NULL,
      phone      VARCHAR(40) DEFAULT '',
      category   VARCHAR(120) DEFAULT '',
      address    VARCHAR(500) DEFAULT '',
      notes      TEXT,
      active     TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['pms_orders', `CREATE TABLE pms_orders (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      order_code     VARCHAR(20) DEFAULT NULL,
      order_no       VARCHAR(120) DEFAULT '',
      source         VARCHAR(20) NOT NULL DEFAULT 'manual',
      uni_order_code VARCHAR(120) DEFAULT NULL,
      client_name    VARCHAR(200) NOT NULL,
      client_phone   VARCHAR(40) DEFAULT '',
      party          VARCHAR(200) DEFAULT '',
      channel        VARCHAR(80) DEFAULT '',
      sales_person_id INT DEFAULT NULL,
      product        VARCHAR(300) NOT NULL,
      sku            VARCHAR(120) DEFAULT '',
      category       VARCHAR(80) DEFAULT '',
      yarn           VARCHAR(200) DEFAULT '',
      color          VARCHAR(120) DEFAULT '',
      sizes          VARCHAR(300) DEFAULT '',
      qty            INT NOT NULL DEFAULT 1,
      order_type     VARCHAR(20) NOT NULL DEFAULT 'new',
      priority       VARCHAR(20) NOT NULL DEFAULT 'normal',
      flags          VARCHAR(300) DEFAULT '',
      description    TEXT,
      photo          LONGTEXT,
      order_date     DATE NOT NULL,
      delivery_date  DATE DEFAULT NULL,
      status         VARCHAR(20) NOT NULL DEFAULT 'active',
      created_by     INT DEFAULT NULL,
      created_at     DATETIME NOT NULL,
      completed_at   DATETIME DEFAULT NULL,
      UNIQUE KEY uq_pms_order_code (order_code),
      KEY idx_pms_orders_status (status),
      KEY idx_pms_orders_uni (uni_order_code)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['pms_order_steps', `CREATE TABLE pms_order_steps (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      order_id    INT NOT NULL,
      step_id     INT DEFAULT NULL,
      step_no     INT NOT NULL,
      name        VARCHAR(160) NOT NULL,
      tat_days    DECIMAL(5,1) NOT NULL DEFAULT 1,
      condition_key VARCHAR(40) DEFAULT NULL,
      fill_label  VARCHAR(160) DEFAULT '',
      uses_vendor TINYINT(1) NOT NULL DEFAULT 0,
      status      VARCHAR(12) NOT NULL DEFAULT 'waiting',
      doer_id     INT DEFAULT NULL,
      vendor_id   INT DEFAULT NULL,
      planned_at  DATETIME DEFAULT NULL,
      actual_at   DATETIME DEFAULT NULL,
      done_by     INT DEFAULT NULL,
      fill_value  VARCHAR(300) DEFAULT '',
      remarks     TEXT,
      KEY idx_pms_os_order (order_id, step_no),
      KEY idx_pms_os_open (status, doer_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['pms_order_updates', `CREATE TABLE pms_order_updates (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      order_id   INT NOT NULL,
      user_id    INT DEFAULT NULL,
      kind       VARCHAR(20) NOT NULL DEFAULT 'note',
      text       TEXT,
      created_at DATETIME NOT NULL,
      KEY idx_pms_up_order (order_id),
      KEY idx_pms_up_time (created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // ── Shopify's own history, 2018 to the cutover ────────────────────────
  // Neither Vin eRetail nor Unicommerce was in the picture before 15 May 2026,
  // so everything the store sold in its first eight years lived only in
  // Shopify. The client exported it (450,584 orders, 22 Jun 2018 onward) and
  // backend/scripts/import-shopify-history.js loads it here, once.
  //
  // Nothing writes to these tables on a schedule. They are a fixed record of a
  // closed period: the live syncs own everything from the cutover forward, and
  // the ims_orders view takes these rows only for dates before it, so the two
  // can never count the same order twice.
  //
  // order_no is Shopify's order name ("Bunai483052"); order_ref is the digits
  // alone, which is what Vin eRetail stores in ext_order_no — kept as its own
  // indexed column so the overlap can be checked without a LIKE on every row.
  ['sfy_orders', `CREATE TABLE sfy_orders (
      order_no        VARCHAR(60) NOT NULL PRIMARY KEY,
      order_ref       VARCHAR(40) NULL,
      order_date      DATETIME NULL,
      status          VARCHAR(40) NULL,
      fulfillment     VARCHAR(40) NULL,
      order_amount    DECIMAL(12,2) NULL,
      subtotal        DECIMAL(12,2) NULL,
      shipping        DECIMAL(12,2) NULL,
      taxes           DECIMAL(12,2) NULL,
      discount_amount DECIMAL(12,2) NULL,
      discount_code   VARCHAR(160) NULL,
      payment_method  VARCHAR(120) NULL,
      customer_name   VARCHAR(200) NULL,
      customer_email  VARCHAR(255) NULL,
      customer_phone  VARCHAR(40) NULL,
      ship_city       VARCHAR(120) NULL,
      ship_state      VARCHAR(120) NULL,
      ship_pincode    VARCHAR(20) NULL,
      cancelled_at    DATETIME NULL,
      total_lines     INT NOT NULL DEFAULT 0,
      KEY idx_sfy_o_date (order_date),
      KEY idx_sfy_o_ref (order_ref),
      KEY idx_sfy_o_phone (customer_phone)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // status is carried on the item, not looked up through the order, because
  // every page that reads items filters with LOWER(status) <> 'cancelled' —
  // and LOWER(NULL) is NULL, which is not true, so a null here would drop all
  // eight years of history from the SKU and unit figures without any error.
  // The export has no per-line status, so it is the order's: a cancelled order
  // cancels its lines, anything else counts.
  // ── Shopify customers, rolled up ──────────────────────────────────────
  // One row per customer, rebuilt by the Shopify sync. The calling list needs
  // every customer's order count, spend and rhythm, and working that out from
  // 450,000 orders — grouping on a phone number dug out with REGEXP_REPLACE,
  // joined to the line items — took 43 seconds a page. The orders only change
  // eight times a day, so it is worked out eight times a day instead of on
  // every load.
  //
  // What is NOT stored is anything that depends on today: days since the last
  // order, whether they are overdue. Those are read off these columns at query
  // time, which is cheap, and storing them would make the table wrong by
  // morning.
  // What the team did about a customer: a WhatsApp, an email, a call. One row
  // per contact, never edited into the one before, so the history is the rows.
  // Keyed on the customer's phone, because sfy_customers is rebuilt whole by
  // every Shopify sync and a row id there means nothing from one run to the
  // next. The times are written by the app from the database clock (UTC) and
  // shown in India's time, like every other log here.
  // Attendance (People → Attendance): the HR team's list of people, and one
  // status per person per day.
  ['att_people', `CREATE TABLE att_people (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    position INT NOT NULL DEFAULT 0,
    active TINYINT(1) NOT NULL DEFAULT 1
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['att_marks', `CREATE TABLE att_marks (
    person_id INT NOT NULL,
    day DATE NOT NULL,
    status VARCHAR(30) NOT NULL,
    updated_by_name VARCHAR(120) NOT NULL DEFAULT '',
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (person_id, day),
    KEY idx_att_day (day)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Vendor PO (Inventory → Vendor PO): what is issued to a vendor - the vendor
  // from the Vendor Name book, its name and company as they were on the day,
  // the date, and as many particulars as there are. po_no is BUN-PO- and the id.
  ['vendor_pos', `CREATE TABLE vendor_pos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    po_no VARCHAR(30) NOT NULL DEFAULT '',
    vendor_id INT NULL,
    vendor_name VARCHAR(160) NOT NULL DEFAULT '',
    vendor_company VARCHAR(200) NOT NULL DEFAULT '',
    po_date DATE NOT NULL,
    notes VARCHAR(2000) NOT NULL DEFAULT '',
    total_qty DECIMAL(14,3) NULL,
    created_by INT NULL,
    created_by_name VARCHAR(120) NOT NULL DEFAULT '',
    updated_by_name VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY idx_vendor_po_date (po_date),
    KEY idx_vendor_po_vendor (vendor_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['vendor_po_lines', `CREATE TABLE vendor_po_lines (
    id INT AUTO_INCREMENT PRIMARY KEY,
    po_id INT NOT NULL,
    position INT NOT NULL DEFAULT 0,
    particular VARCHAR(255) NOT NULL,
    qty DECIMAL(12,3) NULL,
    unit VARCHAR(20) NOT NULL DEFAULT '',
    remarks VARCHAR(500) NOT NULL DEFAULT '',
    KEY idx_vendor_po_lines (po_id, position)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Inventory Ageing (Inventory → Inventory Ageing): the inward batches the team enters
  // (a SKU, the day it was inwarded, how many, and when it was received from the vendor).
  // Where a SKU has none, its age is estimated from the daily stock history.
  ['stock_batches', `CREATE TABLE stock_batches (
    id INT AUTO_INCREMENT PRIMARY KEY,
    sku VARCHAR(120) NOT NULL,
    warehouse VARCHAR(80) NOT NULL DEFAULT 'bunai',
    inward_date DATE NOT NULL,
    receive_date DATE NULL,
    qty DECIMAL(12,3) NOT NULL,
    note VARCHAR(255) NOT NULL DEFAULT '',
    created_by INT NULL,
    created_by_name VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    KEY idx_stock_batch_sku (sku, inward_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // GRN (Inventory → Inventory Ageing → GRN): a delivery from a vendor. The receive date is the day the
  // goods came in; the inward date is the day, after scanning and checking (rejected and damaged taken
  // out), they went live on the website - and the ageing counts from that one. Each line is one SKU.
  ['grns', `CREATE TABLE grns (
    id INT AUTO_INCREMENT PRIMARY KEY,
    grn_no VARCHAR(20) NOT NULL DEFAULT '',
    vendor_id INT NULL,
    vendor_name VARCHAR(160) NOT NULL DEFAULT '',
    receive_date DATE NOT NULL,
    inward_date DATE NULL,
    note VARCHAR(500) NOT NULL DEFAULT '',
    created_by INT NULL,
    created_by_name VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY idx_grn_receive (receive_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['grn_lines', `CREATE TABLE grn_lines (
    id INT AUTO_INCREMENT PRIMARY KEY,
    grn_id INT NOT NULL,
    sku VARCHAR(120) NOT NULL,
    received_qty DECIMAL(12,3) NOT NULL DEFAULT 0,
    rejected_qty DECIMAL(12,3) NOT NULL DEFAULT 0,
    damaged_qty DECIMAL(12,3) NOT NULL DEFAULT 0,
    inward_qty DECIMAL(12,3) NOT NULL DEFAULT 0,
    KEY idx_grn_lines (grn_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // The colours of a style's kurta, pant and dupatta, filled in by the team (Inventory Ageing).
  ['style_colours', `CREATE TABLE style_colours (
    style VARCHAR(120) NOT NULL PRIMARY KEY,
    kurta VARCHAR(60) NOT NULL DEFAULT '',
    pant VARCHAR(60) NOT NULL DEFAULT '',
    dupatta VARCHAR(60) NOT NULL DEFAULT '',
    updated_by_name VARCHAR(120) NOT NULL DEFAULT '',
    updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Production checklist (Inventory → Production Checklist): a row per style
  // being made, the team's own steps, and one tick per style and step.
  ['prodcheck_steps', `CREATE TABLE prodcheck_steps (
    id INT AUTO_INCREMENT PRIMARY KEY,
    label VARCHAR(80) NOT NULL,
    position INT NOT NULL DEFAULT 0,
    active TINYINT(1) NOT NULL DEFAULT 1
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['prodcheck_items', `CREATE TABLE prodcheck_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    style_id VARCHAR(120) NOT NULL,
    product VARCHAR(255) NOT NULL DEFAULT '',
    qty INT NULL,
    notes VARCHAR(2000) NOT NULL DEFAULT '',
    due_date DATE NULL,
    created_by INT NULL,
    created_by_name VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY idx_prodcheck_due (due_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['prodcheck_ticks', `CREATE TABLE prodcheck_ticks (
    item_id INT NOT NULL,
    step_id INT NOT NULL,
    done_by INT NULL,
    done_by_name VARCHAR(120) NOT NULL DEFAULT '',
    done_at DATETIME NOT NULL,
    PRIMARY KEY (item_id, step_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // The vendor book (Inventory → Vendor Name): who, their company and address,
  // their phone, and the styles they make - a JSON list, one entry per style.
  ['vendor_book', `CREATE TABLE vendor_book (
    id INT AUTO_INCREMENT PRIMARY KEY,
    vendor_name VARCHAR(160) NOT NULL,
    company VARCHAR(200) NOT NULL DEFAULT '',
    address VARCHAR(600) NOT NULL DEFAULT '',
    phone VARCHAR(40) NOT NULL DEFAULT '',
    styles TEXT NULL,
    created_by INT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  // One row per call to a vendor, as SCOT keeps them for customers.
  ['vendor_calls', `CREATE TABLE vendor_calls (
    id INT AUTO_INCREMENT PRIMARY KEY,
    vendor_id INT NOT NULL,
    call_date DATE NOT NULL,
    notes TEXT NULL,
    next_call_date DATE NULL,
    created_by INT NULL,
    created_by_name VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    KEY idx_vendor_calls (vendor_id, call_date, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['scot_contacts', `CREATE TABLE scot_contacts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(20) NOT NULL,
    channel VARCHAR(12) NOT NULL,
    contact_date DATE NOT NULL,
    email VARCHAR(255) NOT NULL DEFAULT '',
    message TEXT NULL,
    reply TEXT NULL,
    next_call_date DATE NULL,
    attachments TEXT NULL,
    created_by INT NULL,
    created_by_name VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY idx_scot_contacts (phone, channel, contact_date, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Mulmul product costing, from the client's cost sheet: a product (SKU), and
  // one line per cost component. amount = qty x rate, worked out by the API.
  ['mulmul_costs', `CREATE TABLE mulmul_costs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    sku VARCHAR(120) NOT NULL,
    category VARCHAR(120) NOT NULL DEFAULT '',
    created_by INT NULL,
    updated_by_name VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY uq_mulmul_sku (sku)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['mulmul_cost_lines', `CREATE TABLE mulmul_cost_lines (
    id INT AUTO_INCREMENT PRIMARY KEY,
    cost_id INT NOT NULL,
    position INT NOT NULL DEFAULT 0,
    component VARCHAR(60) NOT NULL,
    material VARCHAR(255) NOT NULL DEFAULT '',
    qty DECIMAL(12,3) NULL,
    uom VARCHAR(20) NOT NULL DEFAULT '',
    rate DECIMAL(12,2) NULL,
    amount DECIMAL(14,2) NULL,
    vendor VARCHAR(255) NOT NULL DEFAULT '',
    notes VARCHAR(1000) NOT NULL DEFAULT '',
    KEY idx_mulmul_lines (cost_id, position)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // The content calendar, kept in the app: its columns (channels), the months
  // made, and one row per day and channel that has something planned.
  ['content_calendar_channels', `CREATE TABLE content_calendar_channels (
    ch_key VARCHAR(60) NOT NULL PRIMARY KEY,
    label VARCHAR(80) NOT NULL,
    position INT NOT NULL DEFAULT 0
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  //
  // Each brand - Bunai, Aaheli, Mulmul - has a calendar of its own; the
  // channels are shared. brand is part of every key. The tables were first
  // made without it, so on a database that has them already the column is
  // added by COLUMNS below (every old row is Bunai's) and the keys were
  // re-made once by hand on 19 Oct 2026:
  //   ALTER TABLE content_calendar_months DROP PRIMARY KEY, ADD PRIMARY KEY (brand, ym);
  //   ALTER TABLE content_calendar_items  DROP PRIMARY KEY, ADD PRIMARY KEY (brand, day_date, channel);
  //   ALTER TABLE content_calendar_done   DROP PRIMARY KEY, ADD PRIMARY KEY (brand, day_date, channel);
  ['content_calendar_months', `CREATE TABLE content_calendar_months (
    brand VARCHAR(20) NOT NULL DEFAULT 'bunai',
    ym CHAR(7) NOT NULL,
    created_by_name VARCHAR(120) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    PRIMARY KEY (brand, ym)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['content_calendar_items', `CREATE TABLE content_calendar_items (
    brand VARCHAR(20) NOT NULL DEFAULT 'bunai',
    day_date DATE NOT NULL,
    channel VARCHAR(60) NOT NULL,
    text VARCHAR(2000) NOT NULL,
    updated_by_name VARCHAR(120) NOT NULL DEFAULT '',
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (brand, day_date, channel)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Which content-calendar items went out: one row per day and channel ticked.
  // The plan itself stays in the team's Google Sheet; the text ticked against
  // is kept so a plan reworded afterwards can be spotted.
  ['content_calendar_done', `CREATE TABLE content_calendar_done (
    brand VARCHAR(20) NOT NULL DEFAULT 'bunai',
    day_date DATE NOT NULL,
    channel VARCHAR(60) NOT NULL,
    item_text TEXT NULL,
    done_by INT NULL,
    done_by_name VARCHAR(120) NOT NULL DEFAULT '',
    done_at DATETIME NOT NULL,
    PRIMARY KEY (brand, day_date, channel)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['sfy_customers', `CREATE TABLE sfy_customers (
      phone       VARCHAR(20) NOT NULL PRIMARY KEY,
      name        VARCHAR(200) DEFAULT '',
      email       VARCHAR(255) DEFAULT '',
      city        VARCHAR(120) DEFAULT '',
      state       VARCHAR(120) DEFAULT '',
      orders      INT NOT NULL DEFAULT 0,
      units       INT NOT NULL DEFAULT 0,
      value       DECIMAL(14,2) NOT NULL DEFAULT 0,
      first_order DATETIME NULL,
      last_order  DATETIME NULL,
      -- Average days between orders. Null for a one-time buyer, who has no
      -- rhythm to be late against.
      gap_days    INT NULL,
      rebuilt_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_sfy_c_value (value),
      KEY idx_sfy_c_last (last_order),
      KEY idx_sfy_c_name (name)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Shopify customers who signed up but have never ordered: the people the
  // calling list cannot see, because sfy_customers is built from orders. Keyed
  // on Shopify's customer id - a third of them have no phone at all.
  //
  // phone is the same last-10-digits key sfy_customers uses, so a contact
  // logged against a prospect carries over to the calling list once they
  // order. The Shopify sync adds new sign-ups and deletes anyone whose phone
  // or email has since appeared on an order. The consents are 1/0, and NULL
  // where there is no email or phone to consent with. There is no WhatsApp
  // consent: the API has none, and the store's export said no for everyone.
  ['sfy_prospects', `CREATE TABLE sfy_prospects (
      customer_id      BIGINT NOT NULL PRIMARY KEY,
      name             VARCHAR(200) NOT NULL DEFAULT '',
      email            VARCHAR(255) NOT NULL DEFAULT '',
      phone            VARCHAR(20) NOT NULL DEFAULT '',
      phone_full       VARCHAR(40) NOT NULL DEFAULT '',
      city             VARCHAR(120) NOT NULL DEFAULT '',
      state            VARCHAR(120) NOT NULL DEFAULT '',
      country          VARCHAR(8) NOT NULL DEFAULT '',
      accepts_email    TINYINT(1) NULL,
      accepts_sms      TINYINT(1) NULL,
      signed_up        DATETIME NULL,
      updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_sfy_p_phone (phone),
      KEY idx_sfy_p_email (email),
      KEY idx_sfy_p_signed (signed_up)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // ── Bunai B2B parties ────────────────────────────────────────────────
  // Everyone the wholesale side is talking to, whether or not they have
  // bought yet. b2b_orders only knows a party once an order exists, so a shop
  // being courted had nowhere to be written down.
  //
  // There is no 'customer' or 'prospect' column, deliberately. The difference
  // is simply whether the party has an order: one arrives and they are a
  // customer, with nobody having to remember to change a field. Which is what
  // the two sub-tabs read.
  ['b2b_parties', `CREATE TABLE b2b_parties (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      party_name     VARCHAR(255) NOT NULL,
      contact_person VARCHAR(255) DEFAULT '',
      email          VARCHAR(255) DEFAULT '',
      phone          VARCHAR(50) DEFAULT '',
      city           VARCHAR(160) DEFAULT '',
      notes          VARCHAR(1000) DEFAULT '',
      created_by     INT DEFAULT NULL,
      created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_b2b_party (party_name),
      KEY idx_b2b_party_city (city)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // ── Sample Style MIS ──────────────────────────────────────────────────
  // The design side of the business, which nothing here has covered: a style
  // is sampled, costed against a vendor quote, priced for the website and for
  // Myntra, and either goes into production or does not. The columns are the
  // client's own, taken from the workbook they sent rather than invented.
  //
  // Costing and pricing are DECIMAL and nullable on purpose. A style being
  // costed has some of these and not others for weeks, and a zero would read
  // as "free" where the truth is "not decided yet".
  //
  // final_costing is stored, not computed. It is a decision — often neither of
  // the two quotes — and the sheet treats it that way.
  ['sample_styles', `CREATE TABLE sample_styles (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      style_id       VARCHAR(120) NOT NULL,
      image_url      VARCHAR(1000) DEFAULT '',
      notes          TEXT NULL,
      kurta_fabric   VARCHAR(255) DEFAULT '',
      pant_fabric    VARCHAR(255) DEFAULT '',
      dupatta_fabric VARCHAR(255) DEFAULT '',
      fabric_remarks VARCHAR(1000) DEFAULT '',
      has_lining     VARCHAR(3) DEFAULT '',
      lining_fabric  VARCHAR(255) DEFAULT '',
      status         VARCHAR(20) DEFAULT 'Outstanding',
      costing_us     DECIMAL(12,2) DEFAULT NULL,
      costing_vendor DECIMAL(12,2) DEFAULT NULL,
      final_costing  DECIMAL(12,2) DEFAULT NULL,
      price_website  DECIMAL(12,2) DEFAULT NULL,
      price_myntra   DECIMAL(12,2) DEFAULT NULL,
      -- Which line of the client's sheet this style owns, so an edit rewrites
      -- that line instead of leaving a second copy underneath it.
      sheet_row      INT DEFAULT NULL,
      created_by     INT DEFAULT NULL,
      created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_sample_style (style_id),
      KEY idx_sample_status (status),
      KEY idx_sample_updated (updated_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Who changed a sample style, when, and what: one row a save, the fields
  // that changed as JSON [{ field, label, from, to }], written as the page
  // shows them (vendor by name, money as typed). Kept after a style is deleted.
  ['sample_style_log', `CREATE TABLE sample_style_log (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      sample_id   INT NOT NULL,
      style_id    VARCHAR(120) NOT NULL DEFAULT '',
      action      VARCHAR(10) NOT NULL DEFAULT 'edited',
      changes     TEXT NULL,
      user_id     INT NULL,
      user_name   VARCHAR(120) NOT NULL DEFAULT '',
      at          DATETIME NOT NULL,
      KEY idx_ssl_sample (sample_id, at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // Same shape and purpose as sample_style_log above, reused (via
  // backend/src/services/editHistory.js) for every other "History" button:
  // Product Cost (Mulmul/Bunai/Vendor, sharing mulmul_costs), Vendor PO,
  // Vendor Name, and Receiving (challan/GRN).
  ['mulmul_cost_log', `CREATE TABLE mulmul_cost_log (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      cost_id     INT NOT NULL,
      action      VARCHAR(10) NOT NULL DEFAULT 'edited',
      changes     TEXT NULL,
      user_id     INT NULL,
      user_name   VARCHAR(120) NOT NULL DEFAULT '',
      at          DATETIME NOT NULL,
      KEY idx_mcl_cost (cost_id, at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['vendor_po_log', `CREATE TABLE vendor_po_log (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      po_id       INT NOT NULL,
      action      VARCHAR(10) NOT NULL DEFAULT 'edited',
      changes     TEXT NULL,
      user_id     INT NULL,
      user_name   VARCHAR(120) NOT NULL DEFAULT '',
      at          DATETIME NOT NULL,
      KEY idx_vpl_po (po_id, at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['vendor_book_log', `CREATE TABLE vendor_book_log (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      vendor_id   INT NOT NULL,
      action      VARCHAR(10) NOT NULL DEFAULT 'edited',
      changes     TEXT NULL,
      user_id     INT NULL,
      user_name   VARCHAR(120) NOT NULL DEFAULT '',
      at          DATETIME NOT NULL,
      KEY idx_vbl_vendor (vendor_id, at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
  ['grn_log', `CREATE TABLE grn_log (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      grn_id      INT NOT NULL,
      action      VARCHAR(10) NOT NULL DEFAULT 'edited',
      changes     TEXT NULL,
      user_id     INT NULL,
      user_name   VARCHAR(120) NOT NULL DEFAULT '',
      at          DATETIME NOT NULL,
      KEY idx_gl_grn (grn_id, at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  // The live sync's own log. The history import does not write here — it runs
  // by hand, once, and says what it did on the console.
  ['sfy_order_sync_log', `CREATE TABLE sfy_order_sync_log (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      started_at  DATETIME NOT NULL,
      ended_at    DATETIME NULL,
      days        INT NULL,
      orders_seen INT NOT NULL DEFAULT 0,
      orders_new  INT NULL,
      ok          TINYINT(1) NOT NULL DEFAULT 0,
      error       TEXT NULL,
      KEY idx_sfy_sl (started_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],

  ['sfy_order_items', `CREATE TABLE sfy_order_items (
      id           BIGINT AUTO_INCREMENT PRIMARY KEY,
      order_no     VARCHAR(60) NOT NULL,
      sku          VARCHAR(160) NULL,
      sku_name     VARCHAR(500) NULL,
      status       VARCHAR(40) NULL,
      order_qty    INT NOT NULL DEFAULT 0,
      unit_price   DECIMAL(12,2) NULL,
      discount_amt DECIMAL(12,2) NULL,
      KEY idx_sfy_i_order (order_no),
      KEY idx_sfy_i_sku (sku)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`],
];

// Columns added after a table first shipped. [table, column, DDL fragment]
// A database created from TABLES above already has all of them — the lookup in
// migrations.js skips every one of these on a modern schema.
const COLUMNS = [
  // B2B party details the client asked for beyond the sheet's own columns.
  // Kept in the app only; the sheet's layout is the client's and stays as it is.
  ['b2b_orders', 'owner_name', `VARCHAR(255) DEFAULT '' AFTER contact_person`],
  ['b2b_orders', 'email2', `VARCHAR(255) DEFAULT '' AFTER email`],
  ['b2b_orders', 'whatsapp', `VARCHAR(50) DEFAULT '' AFTER phone`],
  ['b2b_orders', 'address', `VARCHAR(500) DEFAULT '' AFTER whatsapp`],
  ['b2b_orders', 'state', `VARCHAR(120) DEFAULT '' AFTER city`],
  ['b2b_orders', 'pincode', `VARCHAR(12) DEFAULT '' AFTER state`],
  // GST on a B2B order: the value before tax and the rate. total_order_value is
  // the amount with GST, which is what the party owes. NULL rate = no GST (every
  // order saved before GST existed).
  ['b2b_orders', 'subtotal', `DECIMAL(14,2) DEFAULT NULL AFTER rate_per_piece`],
  ['b2b_orders', 'gst_rate', `DECIMAL(5,2) DEFAULT NULL AFTER subtotal`],
  // Two books on one page: domestic B2B (the original, every older row) and
  // exports. An export order is in its own currency; domestic is rupees.
  ['b2b_orders', 'book', `VARCHAR(10) NOT NULL DEFAULT 'domestic' AFTER id`],
  ['b2b_orders', 'currency', `VARCHAR(3) NOT NULL DEFAULT 'INR' AFTER gst_rate`],
  ['b2b_parties', 'book', `VARCHAR(10) NOT NULL DEFAULT 'domestic' AFTER id`],
  // A vendor call's notes per style: JSON [{ style, note }].
  ['vendor_calls', 'style_notes', `TEXT NULL AFTER notes`],
  // Product cost: one list per brand, and the vendor's and the final costing
  // beside the tentative one (the sum of the lines).
  ['mulmul_costs', 'brand', `VARCHAR(20) NOT NULL DEFAULT 'mulmul' AFTER id`],
  ['mulmul_costs', 'vendor_cost', `DECIMAL(14,2) NULL AFTER category`],
  ['mulmul_costs', 'final_cost', `DECIMAL(14,2) NULL AFTER vendor_cost`],
  // Bunai's sheet: overhead and profit (rupees or a percent), GST, the photo.
  ['mulmul_costs', 'overhead', `DECIMAL(14,2) NULL AFTER final_cost`],
  ['mulmul_costs', 'overhead_type', `VARCHAR(4) NOT NULL DEFAULT 'amt' AFTER overhead`],
  ['mulmul_costs', 'profit', `DECIMAL(14,2) NULL AFTER overhead_type`],
  ['mulmul_costs', 'profit_type', `VARCHAR(4) NOT NULL DEFAULT 'amt' AFTER profit`],
  ['mulmul_costs', 'gst_rate', `DECIMAL(5,2) NULL AFTER profit_type`],
  ['mulmul_costs', 'image_url', `VARCHAR(1000) NOT NULL DEFAULT '' AFTER gst_rate`],
  // Sample styles: a wholesale price beside website and Myntra. App only - the
  // client's sheet keeps its sixteen columns.
  ['sample_styles', 'price_wholesale', `DECIMAL(12,2) DEFAULT NULL AFTER price_myntra`],
  // The vendor making the style, from the Vendor Name book. App only, as above.
  ['sample_styles', 'vendor_id', `INT NULL AFTER price_wholesale`],
  // Who saved the style last, for the Last edited column; the history is in sample_style_log.
  ['sample_styles', 'updated_by_name', `VARCHAR(120) NOT NULL DEFAULT '' AFTER created_by`],
  // Is this style a repeat of an earlier one - Yes, No, or Other with its own
  // short note. Shown right after Final costing. App only, as above.
  ['sample_styles', 'repeat_status', `VARCHAR(10) NOT NULL DEFAULT '' AFTER final_costing`],
  ['sample_styles', 'repeat_note', `VARCHAR(255) NOT NULL DEFAULT '' AFTER repeat_status`],
  // Vendor PO in the client's chosen layout (10 Dec 2026): a vendor GSTIN, validity dates,
  // merchandiser, GST on the PO, and per line barcode, HSN, colour, size, design no.,
  // qty per set, MRP, rate and amount. Old POs keep these empty and still print.
  // A receiving challan (goods received, pending QC) becomes a GRN once QC is done.
  // Shopify gives every size of a product the same SKU (BUNA-IH-106 for S, M, L...), so the size lives only in the
  // variant ("S"). NULL = the line was read before the variant was kept; '' = a product with no variants.
  ['sfy_order_items', 'variant_title', `VARCHAR(120) NULL AFTER sku_name`],
  ['grns', 'challan_no', `VARCHAR(20) NOT NULL DEFAULT '' AFTER grn_no`],
  ['grns', 'vendor_challan_no', `VARCHAR(60) NOT NULL DEFAULT '' AFTER challan_no`],
  ['grns', 'vendor_invoice_no', `VARCHAR(60) NOT NULL DEFAULT '' AFTER vendor_challan_no`],
  ['grns', 'colour', `VARCHAR(80) NOT NULL DEFAULT '' AFTER vendor_invoice_no`],
  ['grns', 'qc_status', `VARCHAR(12) NOT NULL DEFAULT 'Done' AFTER inward_source`],
  ['grns', 'qc_date', `DATE NULL AFTER qc_status`],
  ['grns', 'inward_source', `VARCHAR(12) NOT NULL DEFAULT '' AFTER inward_date`],
  ['stock_batches', 'receive_date', `DATE NULL AFTER inward_date`],
  ['stock_batches', 'grn_id', `INT NULL AFTER note`],
  ['vendor_book', 'gstin', `VARCHAR(20) NOT NULL DEFAULT '' AFTER company`],
  // A blacklisted vendor shows a red mark in the Vendor Name list as soon as this is set (19 Dec 2026, Pooja's request).
  ['vendor_book', 'blacklisted', `TINYINT(1) NOT NULL DEFAULT 0 AFTER phone`],
  ['vendor_pos', 'valid_from', `DATE NULL AFTER po_date`],
  ['vendor_pos', 'valid_upto', `DATE NULL AFTER valid_from`],
  ['vendor_pos', 'merchandiser', `VARCHAR(120) NOT NULL DEFAULT '' AFTER valid_upto`],
  ['vendor_pos', 'gst_rate', `DECIMAL(5,2) NULL AFTER total_qty`],
  ['vendor_pos', 'subtotal', `DECIMAL(14,2) NULL AFTER gst_rate`],
  ['vendor_pos', 'gst_amount', `DECIMAL(14,2) NULL AFTER subtotal`],
  ['vendor_pos', 'round_off', `DECIMAL(6,2) NULL AFTER gst_amount`],
  ['vendor_pos', 'net_amount', `DECIMAL(14,2) NULL AFTER round_off`],
  ['vendor_po_lines', 'barcode', `VARCHAR(60) NOT NULL DEFAULT '' AFTER particular`],
  ['vendor_po_lines', 'hsn', `VARCHAR(20) NOT NULL DEFAULT '' AFTER barcode`],
  ['vendor_po_lines', 'colour', `VARCHAR(60) NOT NULL DEFAULT '' AFTER hsn`],
  ['vendor_po_lines', 'size', `VARCHAR(40) NOT NULL DEFAULT '' AFTER colour`],
  ['vendor_po_lines', 'design_no', `VARCHAR(80) NOT NULL DEFAULT '' AFTER size`],
  ['vendor_po_lines', 'qty_per_set', `DECIMAL(10,3) NULL AFTER design_no`],
  ['vendor_po_lines', 'mrp', `DECIMAL(12,2) NULL AFTER qty_per_set`],
  ['vendor_po_lines', 'rate', `DECIMAL(12,2) NULL AFTER unit`],
  ['vendor_po_lines', 'amount', `DECIMAL(14,2) NULL AFTER rate`],
  // Photos on a PO (10 Dec 2026): one per item, and a front and a back for the whole PO. Drive links.
  ['vendor_po_lines', 'image_url', `VARCHAR(1000) NOT NULL DEFAULT '' AFTER remarks`],
  ['vendor_pos', 'front_image', `VARCHAR(1000) NOT NULL DEFAULT '' AFTER notes`],
  ['vendor_pos', 'back_image', `VARCHAR(1000) NOT NULL DEFAULT '' AFTER front_image`],
  // The form was simplified (16 Dec 2026): barcode, HSN, design no., qty/set,
  // MRP and unit dropped from the particulars table, "Particular" relabelled
  // "Style No.", and a Fabric column added beside it. The dropped columns stay
  // in the database (an old PO still has them); only new lines go without.
  ['vendor_po_lines', 'fabric', `VARCHAR(255) NOT NULL DEFAULT '' AFTER particular`],
  // The same details on a prospect, so they are written down before the first order.
  // The content calendar became one per brand; everything before was Bunai's.
  ['content_calendar_months', 'brand', `VARCHAR(20) NOT NULL DEFAULT 'bunai' FIRST`],
  ['content_calendar_items', 'brand', `VARCHAR(20) NOT NULL DEFAULT 'bunai' FIRST`],
  ['content_calendar_done', 'brand', `VARCHAR(20) NOT NULL DEFAULT 'bunai' FIRST`],
  ['b2b_parties', 'owner_name', `VARCHAR(255) NOT NULL DEFAULT '' AFTER contact_person`],
  ['b2b_parties', 'whatsapp', `VARCHAR(50) NOT NULL DEFAULT '' AFTER phone`],
  ['b2b_parties', 'address', `VARCHAR(500) NOT NULL DEFAULT '' AFTER whatsapp`],
  ['b2b_parties', 'state', `VARCHAR(120) NOT NULL DEFAULT '' AFTER city`],
  ['b2b_parties', 'pincode', `VARCHAR(12) NOT NULL DEFAULT '' AFTER state`],
  // uni_returns pehli deploy par in teeno ke bina bani thi. Yeh fields
  // documentation mein nahi hain — pehle asli return ke payload mein mile.
  // CREATE TABLE IF NOT EXISTS maujooda table par kuch nahi karta, isliye
  // inhe yahan se jodna padta hai.
  ['uni_returns', 'channel', `VARCHAR(80) DEFAULT NULL`],
  ['uni_returns', 'challan_no', `VARCHAR(120) DEFAULT NULL`],
  ['uni_returns', 'challan_date', `DATETIME DEFAULT NULL`],
  // orders_seen counts the whole window a run re-pulled, which on the Sales
  // banner read as a daily total — 626 next to a card saying 67. orders_new
  // is the part of that window that was actually new or had changed. NULL,
  // not 0, for the runs that finished before this column existed: we do not
  // know their number, and 0 would claim they found nothing.
  ['uni_order_sync_log', 'orders_new', `INT NULL AFTER orders_seen`],
  ['sample_styles', 'sheet_row', `INT DEFAULT NULL AFTER price_myntra`],
  // Which outfit(s) went to the influencer, and a note on how it went, for the
  // next time anyone considers working with them. The old status column stays
  // where it is: the tracker now only holds approved people, so nothing fills
  // it any more, but there is no reason to throw away what was already there.
  ['influencers', 'outfit', `VARCHAR(1000) DEFAULT '' AFTER collaboration_type`],
  ['influencers', 'remark', `VARCHAR(2000) DEFAULT '' AFTER post_date`],
  // The content the influencer posted: its link, and a note about it if wanted.
  // App only - the team's sheet has no column for it.
  ['influencers', 'content_link', `VARCHAR(500) DEFAULT '' AFTER post_date`],
  ['influencers', 'content_note', `VARCHAR(1000) DEFAULT '' AFTER content_link`],
  // Which of the brands the collaboration is for.
  ['influencers', 'project', `VARCHAR(40) DEFAULT '' AFTER message_sent_on`],
  // Where a Shopify order shipped to, as the two-letter code (IN, US, AE). The
  // store ships abroad and the calling list could not tell a customer in
  // Bengaluru from one in Brisbane. Stored as the code Shopify uses; the page
  // turns it into a name. NULL for an order whose address names no country.
  ['sfy_orders', 'ship_country', `VARCHAR(8) NULL AFTER ship_pincode`],
  // The customer's phone as its last ten digits, worked out by MySQL. Old
  // orders hold it as ",,9876543210", "09876543210", "+919876543210"... so a
  // phone search had to clean every one of 450,000 rows (five seconds); this
  // is indexed. VIRTUAL, so adding it rewrites nothing - only the index is built.
  ['sfy_orders', 'phone10', `VARCHAR(10) GENERATED ALWAYS AS (RIGHT(REGEXP_REPLACE(COALESCE(customer_phone,''),'[^0-9]',''),10)) VIRTUAL`],
  ['sfy_customers', 'country', `VARCHAR(8) DEFAULT '' AFTER state`],
  // hrm_candidates shipped without this one. CREATE TABLE IF NOT EXISTS no-ops
  // once the table is there, so a database that already has it would never get
  // the column and every insert would fail on an unknown field.
  ['hrm_candidates', 'interviewer_email', `VARCHAR(255) DEFAULT '' AFTER profile_position`],
  // The onboarding form is opened by somebody who has no login, so the link
  // itself is the credential: a long random string, one per candidate, good
  // only for their own form.
  ['hrm_candidates', 'joining_form_token', `VARCHAR(64) DEFAULT NULL`],
  ['hrm_candidates', 'joining_form_sent_at', `DATETIME DEFAULT NULL`],
  // The four the client's own candidate sheet keeps, asked for with the bulk
  // upload. The resume here is a link; an uploaded CV is a file, kept apart.
  ['hrm_candidates', 'location', `VARCHAR(255) DEFAULT ''`],
  ['hrm_candidates', 'expected_salary', `VARCHAR(100) DEFAULT ''`],
  ['hrm_candidates', 'notice_period', `VARCHAR(100) DEFAULT ''`],
  ['hrm_candidates', 'resume_link', `VARCHAR(1000) DEFAULT ''`],
  // Where the candidate came from: Naukri, LinkedIn, a referral, a walk-in.
  ['hrm_candidates', 'source', `VARCHAR(120) DEFAULT ''`],
  // hrm_offers existed before this column did, and CREATE TABLE IF NOT EXISTS
  // does nothing to a table that is already there.
  ['hrm_offers', 'cc_emails', `VARCHAR(1000) DEFAULT '' AFTER signatory_phone`],
  ['hrm_offers', 'company_name', `VARCHAR(255) DEFAULT '' AFTER cc_emails`],
  ['hrm_offers', 'company_address1', `VARCHAR(500) DEFAULT '' AFTER company_name`],
  ['hrm_offers', 'company_address2', `VARCHAR(500) DEFAULT '' AFTER company_address1`],

  ['users', 'notification_email', `VARCHAR(255) DEFAULT '' AFTER email`],
  // user_role — separate from app `role`. Decides leave-approval hierarchy
  // (e.g. an IT person may have app role 'admin' but user role 'user',
  // so their leave still goes to their HOD).
  ['users', 'user_role', `ENUM('admin','hod','pc','user') DEFAULT NULL AFTER role`],

  // Who leave requests go to. Before this the approver was "the department HOD,
  // else the lowest-id admin", which on a five-admin account meant one person
  // received everyone's leave whether or not that was anybody's intention.
  // Flagging people here makes the choice explicit and lets two share it.
  ['users', 'is_leave_approver', `TINYINT(1) NOT NULL DEFAULT 0 AFTER user_role`],
  ['users', 'department', `VARCHAR(255) DEFAULT '' AFTER phone`],
  ['users', 'week_off', `VARCHAR(50) DEFAULT '' AFTER department`],
  // No DEFAULT: MySQL rejects a default on TEXT/BLOB (error 1101), which made
  // this ALTER fail silently and left every query selecting extra_off broken.
  ['users', 'extra_off', `TEXT AFTER week_off`],
  ['users', 'exclude_from_reminder', `TINYINT(1) DEFAULT 0 AFTER extra_off`],
  ['users', 'profile_image', `LONGTEXT DEFAULT NULL`],

  // Who owns this unit. Employee 360 lists the units an employee handles and
  // scores them on how many are still active.
  ['clients', 'handler_id', `INT DEFAULT NULL AFTER name`],
  ['clients', 'logo_url', `LONGTEXT DEFAULT NULL AFTER handler_id`],
  ['clients', 'is_active', `TINYINT(1) NOT NULL DEFAULT 1 AFTER logo_url`],

  // Approver: the specific user chosen to approve a delegation task's completion
  // / revision. Kept separate from assigned_by (the delegator) so the doer can
  // never be the approver.
  ['delegation_tasks', 'approver_id', `INT DEFAULT NULL AFTER waiting_approval`],
  // Why a revision was requested. It used to be dropped whenever the task did
  // not need approval — the person typed a reason and it went nowhere.
  ['delegation_tasks', 'revise_reason', `TEXT AFTER remarks`],
  ['delegation_tasks', 'client_id', `INT DEFAULT NULL AFTER remarks`],
  ['delegation_tasks', 'url', `VARCHAR(2048) DEFAULT NULL AFTER client_id`],
  // Overdue reminders. NULL means none sent yet, so the first reminder fires on
  // the 12-hours-overdue rule and every one after it on the 8-hour rule. Stored
  // in UTC and always compared against a UTC string built in JS, so the DB
  // server's own timezone never enters into it.
  ['delegation_tasks', 'last_reminder_at', `DATETIME DEFAULT NULL AFTER url`],
  ['delegation_tasks', 'reminder_count', `INT NOT NULL DEFAULT 0 AFTER last_reminder_at`],
  // A step of a task chain: which chain, its place, its days from the step
  // before, and whether it is still waiting for that step (no due date then).
  ['task_chains', 'steps', `INT NOT NULL DEFAULT 0 AFTER status`],
  ['delegation_tasks', 'chain_id', `INT DEFAULT NULL`],
  ['delegation_tasks', 'chain_step', `INT DEFAULT NULL`],
  ['delegation_tasks', 'chain_days', `INT DEFAULT NULL`],
  ['delegation_tasks', 'chain_locked', `TINYINT(1) NOT NULL DEFAULT 0`],

  // Checklist series metadata — end_date = the series' last date,
  // frequency = daily/weekly/monthly… Both are stored on every row of a series
  // so the "which checklist to delete" list can be built.
  ['checklist_tasks', 'end_date', `DATE DEFAULT NULL AFTER due_date`],
  ['checklist_tasks', 'frequency', `VARCHAR(20) DEFAULT NULL AFTER end_date`],
  ['checklist_tasks', 'revise_reason', `TEXT AFTER remarks`],
  ['checklist_tasks', 'client_id', `INT DEFAULT NULL AFTER remarks`],

  // Pending revised date — held on the approval request until it is approved.
  ['task_approvals', 'new_date', `DATE DEFAULT NULL AFTER note`],

  ['fms_sheets', 'fms_name', `VARCHAR(255) DEFAULT '' AFTER id`],
  ['fms_steps', 'show_cols', `TEXT AFTER extra_col`],
  ['fms_steps', 'delay_reason_col', `VARCHAR(10) DEFAULT '' AFTER show_cols`],
  ['fms_steps', 'doer_name_col', `VARCHAR(10) DEFAULT '' AFTER delay_reason_col`],
  // The header name each mapped column carried when the FMS was saved. Columns
  // move when someone inserts one in the sheet; the letter does not follow, the
  // name does. See services/fmsColumns.js.
  // Some sheets complete a step by ticking a checkbox and derive the actual
  // date from it themselves. Writing a timestamp into that derived column would
  // replace its formula, so the tick is what the app performs instead.
  ['fms_steps', 'complete_col', `VARCHAR(10) DEFAULT '' AFTER doer_name_col`],
  ['fms_steps', 'header_map', `TEXT AFTER doer_name_col`],
  ['fms_extra_rows', 'col_letter', `VARCHAR(10) DEFAULT '' AFTER row_label`],
  ['fms_extra_rows', 'field_type', `VARCHAR(20) DEFAULT 'text' AFTER col_letter`],
  ['fms_extra_rows', 'dropdown_options', `TEXT AFTER field_type`],
  // Required flag — default 1 so existing rows continue to be mandatory.
  ['fms_extra_rows', 'required', `TINYINT(1) DEFAULT 1 AFTER dropdown_options`],
  // On an extra row rather than in the step's header_map: saving an FMS deletes
  // and re-inserts these rows, so anything keyed by row id would go stale.
  ['fms_extra_rows', 'header_name', `VARCHAR(255) DEFAULT '' AFTER required`],
  ['fms_extra_rows', 'header_occ', `INT DEFAULT 0 AFTER header_name`],

  // The weekly check-in: what the employee committed to for that Monday.
  ['week_plans', 'improvement_pct', `DECIMAL(5,2) DEFAULT 0`],
  ['week_plans', 'user_committed_score', `DECIMAL(5,1) DEFAULT NULL AFTER improvement_pct`],
  ['week_plans', 'user_committed_at', `TIMESTAMP NULL DEFAULT NULL AFTER user_committed_score`],

  ['leave_requests', 'dates_json', `TEXT DEFAULT NULL AFTER to_date`],

  // hr_employees — onboarding / lifecycle fields added after the table shipped,
  // to match the client's existing HR tracker sheet.
  ['hr_employees', 'official_email', `VARCHAR(160) DEFAULT NULL`],
  ['hr_employees', 'kra', `TEXT DEFAULT NULL`],
  ['hr_employees', 'offer_letter_date', `VARCHAR(120) DEFAULT NULL`],
  ['hr_employees', 'probation_end_date', `DATE DEFAULT NULL`],
  ['hr_employees', 'confirmation_date', `DATE DEFAULT NULL`],
  ['hr_employees', 'appointment_nda_status', `VARCHAR(120) DEFAULT NULL`],
  ['hr_employees', 'code_of_conduct_status', `VARCHAR(120) DEFAULT NULL`],
  ['hr_employees', 'policy_handbook_status', `VARCHAR(120) DEFAULT NULL`],
  ['hr_employees', 'bg_verification_status', `VARCHAR(120) DEFAULT NULL`],
  ['hr_employees', 'record_log', `TEXT DEFAULT NULL`],
  ['hr_employees', 'performance_remarks', `TEXT DEFAULT NULL`],
];

// ══════════════════════════════════════════════════════
// INDEXES
// Every entry below exists because a query in src/routes filters, joins or
// sorts on exactly those columns in exactly that order. The comment names it.
//   [table, index name, column list, { unique }]
// ══════════════════════════════════════════════════════
const INDEXES = [
  // ── sfy_orders ──
  // A covering index, and it is the difference between the history being
  // usable and not. Counting and summing a year of it — 93,869 of 450,584
  // rows — took 5.4 seconds through idx_sfy_o_date alone, because the index
  // gives the date but every row then has to be fetched for its amount. With
  // the amount and status in the index the range scan answers by itself: 0.28
  // seconds, the same numbers. Every figure on the Sales page is some
  // combination of these three columns over a date window.
  ['sfy_orders', 'idx_sfy_o_date_amt', 'order_date, order_amount, status'],
  ['sfy_orders', 'idx_sfy_o_phone10', 'phone10'],
  ['hrm_candidates', 'idx_hrm_status', 'status'],
  ['hrm_candidates', 'idx_hrm_interview', 'interview_date'],
  ['hrm_candidates', 'idx_hrm_join_token', 'joining_form_token'],
  // ── b2b_orders ──
  // The page filters by either status; the Sales roll-up sums a date window.
  ['b2b_orders', 'idx_b2b_order_status', 'order_status'],
  ['b2b_orders', 'idx_b2b_payment_status', 'payment_status'],
  ['b2b_orders', 'idx_b2b_order_date', 'order_date'],
  ['influencers', 'idx_influencer_status', 'status'],
  ['hrm_message_log', 'idx_hrm_msg_candidate', 'candidate_id'],
  ['hrm_message_log', 'idx_hrm_msg_status', 'status'],
  // ── hr_employees ──
  // Employee code is the human key — unique, but nullable (many NULLs allowed).
  ['hr_employees', 'uq_employee_code', 'employee_code', { unique: true }],
  // Link back to the login account, and the default list ordering.
  ['hr_employees', 'idx_user', 'user_id'],
  ['hr_employees', 'idx_status_name', 'employment_status, full_name'],

  // ── inventory ──
  // The grid filters on status and type; both assignment lookups are by item
  // or by person, and "what is still out" is a query on the spell's state.
  ['inventory_items', 'idx_inventory_status', 'status'],
  ['inventory_items', 'idx_inventory_type', 'type'],
  ['inventory_assignments', 'idx_inv_assign_item', 'item_id'],
  ['inventory_assignments', 'idx_inv_assign_user', 'user_id'],
  ['inventory_assignments', 'idx_inv_assign_status', 'handover_status'],

  // ── users ──
  // HOD scoping: "SELECT id FROM users WHERE department=? AND role NOT IN (…)"
  ['users', 'idx_department', 'department'],
  ['users', 'idx_dept_role', 'department, role'],
  // /api/users lists ORDER BY role DESC, name ASC
  ['users', 'idx_role_name', 'role, name'],

  // ── delegation_tasks ──
  ['delegation_tasks', 'idx_assigned_to', 'assigned_to'],
  ['delegation_tasks', 'idx_chain', 'chain_id, chain_step'],
  ['delegation_tasks', 'idx_status', 'status'],
  ['delegation_tasks', 'idx_due_date', 'due_date'],
  ['delegation_tasks', 'idx_approver', 'approver_id'],
  ['delegation_tasks', 'idx_client', 'client_id'],
  // Dashboard / MIS / Employee 360: one person's work inside a date window,
  // ordered by due date. This is the single hottest access path in the app.
  ['delegation_tasks', 'idx_assigned_due', 'assigned_to, due_date'],
  // …and the same with the status filter folded in (pending/completed cards).
  ['delegation_tasks', 'idx_assigned_status_due', 'assigned_to, status, due_date'],
  // Admin dashboard (no user filter): status + date window across everyone.
  ['delegation_tasks', 'idx_status_due', 'status, due_date'],
  // "Delegated by me" view.
  ['delegation_tasks', 'idx_assigned_by_due', 'assigned_by, due_date'],
  // Employee 360 unit rollup: per-client totals inside a window.
  ['delegation_tasks', 'idx_client_due', 'client_id, due_date'],

  // ── checklist_tasks ──
  ['checklist_tasks', 'idx_assigned_to', 'assigned_to'],
  ['checklist_tasks', 'idx_status', 'status'],
  ['checklist_tasks', 'idx_due_date', 'due_date'],
  ['checklist_tasks', 'idx_end_date', 'end_date'],
  ['checklist_tasks', 'idx_client', 'client_id'],
  ['checklist_tasks', 'idx_assigned_due', 'assigned_to, due_date'],
  ['checklist_tasks', 'idx_assigned_status_due', 'assigned_to, status, due_date'],
  // Daily 10 AM reminder: WHERE status='pending' AND due_date=?
  ['checklist_tasks', 'idx_status_due', 'status, due_date'],
  ['checklist_tasks', 'idx_assigned_by_due', 'assigned_by, due_date'],
  ['checklist_tasks', 'idx_client_due', 'client_id, due_date'],
  // Checklist SERIES operations (group list, group delete, set-end-date) filter
  // on assigned_to + description + frequency. description is TEXT, so a 191-char
  // prefix is the most an index can carry — enough to make these seeks.
  ['checklist_tasks', 'idx_series', 'assigned_to, description(191), frequency'],

  // ── task_approvals ──
  ['task_approvals', 'idx_task', 'task_id, task_type'],
  ['task_approvals', 'idx_requested_to', 'requested_to'],
  // Badge count + inbox: WHERE requested_to=? AND status='pending'
  ['task_approvals', 'idx_requested_to_status', 'requested_to, status'],
  ['task_approvals', 'idx_status_created', 'status, created_at'],
  // "is one already pending for this task?" — checked on every status change.
  ['task_approvals', 'idx_task_status', 'task_id, task_type, status'],

  // ── task_comments ──
  ['task_comments', 'idx_task', 'task_id, task_type'],
  ['task_comments', 'idx_user', 'user_id'],

  // ── task_transfers ── (this table had NO indexes at all)
  ['task_transfers', 'idx_status_created', 'status, created_at'],
  ['task_transfers', 'idx_task_status', 'task_id, task_type, status'],
  ['task_transfers', 'idx_requested_by', 'requested_by, status'],
  ['task_transfers', 'idx_from_user', 'from_user, status'],
  ['task_transfers', 'idx_to_user', 'to_user, status'],

  // ── FMS ──
  ['fms_steps', 'idx_fms', 'fms_id'],
  ['fms_steps', 'idx_fms_order', 'fms_id, step_order'],
  ['fms_step_doers', 'idx_step', 'step_id'],
  ['fms_step_doers', 'idx_user', 'user_id'],
  // Batched doer fetch: WHERE step_id IN (…) — covering, so no row lookups.
  ['fms_step_doers', 'idx_step_user', 'step_id, user_id'],
  ['fms_extra_rows', 'idx_step', 'step_id'],

  // ── week_plans ──
  ['week_plans', 'idx_employee', 'employee_id'],
  ['week_plans', 'idx_start', 'start_date'],
  // Employee 360 weekly table reads one employee across a list of Mondays, and
  // saving a plan is an INSERT … ON DUPLICATE KEY UPDATE — which silently
  // inserts duplicates unless this UNIQUE key exists. Older databases were
  // created without it; migrations.js adds it only when the data allows.
  ['week_plans', 'uq_emp_week', 'employee_id, start_date', { unique: true }],

  // ── holidays ──
  ['holidays', 'idx_date', 'holiday_date'],

  // ── leave_requests ──
  ['leave_requests', 'idx_user', 'user_id'],
  ['leave_requests', 'idx_status', 'status'],
  ['leave_requests', 'idx_approver', 'approver_id'],
  ['leave_requests', 'idx_from', 'from_date'],
  // Approval inbox + badge: WHERE approver_id IN (…) AND status='pending'
  ['leave_requests', 'idx_approver_status', 'approver_id, status'],
  ['leave_requests', 'idx_user_status', 'user_id, status'],
  // Every listing ends with ORDER BY created_at DESC LIMIT 500.
  ['leave_requests', 'idx_created', 'created_at'],

  // ── daily_tasks ──
  ['daily_tasks', 'idx_user_date', 'user_id, entry_date'],
  ['daily_tasks', 'idx_entry_date', 'entry_date'],
  // Client stats page aggregates by client_name (a string, not an FK).
  ['daily_tasks', 'idx_client_name', 'client_name(191)'],
  ['daily_tasks', 'idx_client_user', 'client_name(191), user_id'],

  // ── clients ──
  ['clients', 'idx_handler', 'handler_id'],
  ['clients', 'idx_active_name', 'is_active, name'],
];

// Data fixes that must run after the columns exist. Cheap and idempotent.
// Columns whose DEFINITION changed after they shipped — widening an ENUM, say.
// Adding a column is safe to fire blindly; changing one is not, so each entry
// carries the text that must already be in the live definition for it to be
// considered done. [table, column, new definition, marker]
const WIDENINGS = [
  // 'early_leaving' joined the list when short-notice early departures started
  // being requested through the app rather than over WhatsApp. Adding a value to
  // the end of an ENUM leaves every existing row exactly as it was.
  ['leave_requests', 'leave_type',
   `ENUM('full_day','half_day','work_from_home','extra_working','early_leaving') NOT NULL`,
   'early_leaving'],
  // 'Onboarding' is the stage between being chosen and being sent an offer:
  // the candidate has said yes, and their papers are being collected. It was
  // added after the fact, so existing rows keep whatever status they had.
  ['hrm_candidates', 'status',
   `ENUM('Scheduled','Rescheduled','Selected','Onboarding','Rejected','Offer Sent') DEFAULT 'Scheduled'`,
   'Onboarding'],
  // 'Applied': somebody on file who has not been given an interview yet - what
  // most rows of a bulk upload are. At the end, so no existing row moves.
  ['hrm_candidates', 'status',
   `ENUM('Scheduled','Rescheduled','Selected','Onboarding','Rejected','Offer Sent','Applied') DEFAULT 'Scheduled'`,
   'Applied'],
];

const BACKFILLS = [
  // Sample style statuses renamed on 5 Nov 2026. Both match nothing once run.
  [`UPDATE sample_styles SET status = 'In Production' WHERE status = 'Production'`, 'sample status Production -> In Production'],
  [`UPDATE sample_styles SET status = 'Production Pending' WHERE status = 'Outstanding'`, 'sample status Outstanding -> Production Pending'],
  [`UPDATE users SET user_role=role WHERE user_role IS NULL`, 'backfill user_role from role'],
  // Older rows stored the approver inside assigned_by — recover it where approval was required.
  [`UPDATE delegation_tasks SET approver_id=assigned_by WHERE approval='yes' AND approver_id IS NULL`, 'backfill approver_id'],
  // Overdue reminders started on 2026-08-27. Every task that already existed
  // then is marked as "just reminded" so the feature begins from that day
  // instead of chasing years of backlog the moment it goes live.
  //
  // The created_at cutoff is load-bearing, not decoration. These backfills run
  // on EVERY boot, and a new task also has last_reminder_at IS NULL — without
  // the date this would mute every fresh task on every restart and no reminder
  // would ever fire. With it, the statement matches nothing after the first run.
  [`UPDATE delegation_tasks SET last_reminder_at = UTC_TIMESTAMP()
     WHERE last_reminder_at IS NULL AND created_at < '2026-08-27 00:00:00'`,
   'mute pre-launch tasks for overdue reminders'],

  // ── raw_json, out of the hot tables and into its own ──
  //
  // Copy first, and only let go of what is provably copied: the UPDATE below
  // joins the side table, so a row whose payload did not make it across keeps
  // the one it has. Both statements match nothing on the second run.
  //
  // Emptying the column does not shrink the file on disk - InnoDB keeps those
  // pages for reuse until someone runs OPTIMIZE TABLE - but it does stop them
  // being read into memory, which is the part that was costing anything.
  [`INSERT INTO vin_orders_raw (order_id, raw_json)
     SELECT o.order_id, o.raw_json FROM vin_orders o
      LEFT JOIN vin_orders_raw r ON r.order_id = o.order_id
      WHERE o.raw_json IS NOT NULL AND r.order_id IS NULL`,
   'move order payloads into vin_orders_raw'],
  [`INSERT INTO vin_returns_raw (return_no, raw_json)
     SELECT o.return_no, o.raw_json FROM vin_returns o
      LEFT JOIN vin_returns_raw r ON r.return_no = o.return_no
      WHERE o.raw_json IS NOT NULL AND r.return_no IS NULL`,
   'move return payloads into vin_returns_raw'],
  [`UPDATE vin_orders o JOIN vin_orders_raw r ON r.order_id = o.order_id
      SET o.raw_json = NULL WHERE o.raw_json IS NOT NULL`,
   'release order payloads from vin_orders'],
  [`UPDATE vin_returns o JOIN vin_returns_raw r ON r.return_no = o.return_no
      SET o.raw_json = NULL WHERE o.raw_json IS NOT NULL`,
   'release return payloads from vin_returns'],

  // ── ims_* views: one shape across the Vinculum → Unicommerce cutover ──
  //
  // The client moved to Unicommerce on 1 October 2026. The pages used to read
  // vin_* directly; pointing them at uni_* instead would have thrown away
  // everything before that date, and reading both in every route would have
  // put the migration into a dozen queries. These views carry the column names
  // the pages already use, so a route changes by one identifier.
  //
  // Stock is NOT a union. Stock means "right now", and right now lives only in
  // Unicommerce — vin_inventory is all zeros since inventory moved, and adding
  // it would contribute nothing but noise.
  // Myntra Gujarat is left out of the stock views (10 Dec 2026): it is no longer worked on, holds no
  // stock, and the client asked for all its SKUs gone from the stock screens. The rows stay in
  // uni_inventory and its history in uni_inventory_daily, untouched; to bring it back, take the
  // WHERE off these two views (and the facility off the sync's skip list).
  [`CREATE OR REPLACE VIEW ims_inventory AS
      SELECT sku, facility AS warehouse, inventory AS qty, synced_at
        FROM uni_inventory WHERE facility <> 'MYNTRA_GUJRAT'`, 'view ims_inventory'],
  [`CREATE OR REPLACE VIEW ims_skus AS
      SELECT sku, name AS description, enabled AS is_active
        FROM uni_items`, 'view ims_skus'],
  // The pages ask for kind='inventory'; the Unicommerce sync logs it as
  // 'stock'. Renaming it here keeps that difference out of the routes.
  // Past-day stock. vin_inventory_daily holds exactly one day — the 3 October
  // run, all zeros, taken after inventory had already moved — so unioning it
  // would publish a day that misrepresents what was actually in the warehouse.
  // Same reasoning as ims_inventory: stock reads Unicommerce only.
  [`CREATE OR REPLACE VIEW ims_inventory_daily AS
      SELECT day, sku, facility AS warehouse, inventory AS qty
        FROM uni_inventory_daily WHERE facility <> 'MYNTRA_GUJRAT'`, 'view ims_inventory_daily'],
  [`CREATE OR REPLACE VIEW ims_sync_log AS
      SELECT id, CASE WHEN kind = 'stock' THEN 'inventory' ELSE kind END AS kind,
             started_at, ended_at, rows_seen, ok, error
        FROM uni_sync_log`, 'view ims_sync_log'],

  // Orders ARE a union, because the history matters — and it has to be
  // deduplicated. During the 1-3 October handover the same Myntra order was
  // pulled by both systems: Vin eRetail stores the channel's UUID in
  // ext_order_no, which is the very value Unicommerce uses as its own code.
  // 14 orders overlap that way. A plain UNION ALL would count them, and their
  // money, twice. Unicommerce wins, being the system that still gets updates.
  // The cutover date does the heavy lifting below. Unicommerce holds nothing
  // before it, so no earlier Vin eRetail order can be a duplicate and the
  // expensive check is skipped for all of them. Without that guard the
  // OR-across-two-columns lookup runs for every one of ~4,800 rows and cannot
  // use an index: the reorder query took 2.5s, against 114ms with it. The date
  // is read from the data, not written in, so it stays correct by itself.
  // One more thing the two systems disagree about: the clock. Vin eRetail
  // records order_date in IST, Unicommerce in UTC — the same Myntra order came
  // through as 12:41 from one and 07:11 from the other. Unioned raw, the view
  // hands every reader a column that means IST before 1 October and UTC after,
  // and nothing downstream can tell which row is which.
  //
  // So the Unicommerce side is converted here, once, rather than in each query
  // that touches it. 65 of its 626 orders — one in ten, every one placed
  // between midnight and 05:30 IST — were being reported on the previous day,
  // and the daily revenue chart had a silent step in it at the handover.
  //
  // The cutover comparison below needs the same treatment: it holds a Vin
  // eRetail timestamp against Unicommerce's earliest, and those were 5:30
  // apart too.
  [`CREATE OR REPLACE VIEW ims_orders AS
      SELECT v.order_id, v.ext_order_no, v.order_date, v.status, v.channel_name,
             v.order_amount, v.payment_method, v.customer_name, v.customer_phone,
             v.ship_city, v.ship_state, v.synced_at, 'vinculum' AS source
        FROM vin_orders v
       WHERE v.channel_name NOT LIKE 'Shopify%'
         AND (v.order_date < (SELECT MIN(order_date) + INTERVAL 330 MINUTE FROM uni_orders)
          OR NOT EXISTS (SELECT 1 FROM uni_orders u
                          WHERE u.code = v.ext_order_no OR u.display_code = v.ext_order_no
                             OR u.code = v.order_id    OR u.display_code = v.order_id))
      UNION ALL
      SELECT u.code, u.display_code, u.order_date + INTERVAL 330 MINUTE, u.status, u.channel,
             u.order_amount, CASE WHEN u.cod = 1 THEN 'COD' ELSE 'Prepaid' END,
             u.customer_name, u.notification_mobile, u.ship_city, u.ship_state,
             u.synced_at, 'unicommerce'
        FROM uni_orders u
       WHERE u.channel NOT LIKE 'Shopify%'
      UNION ALL
      -- Every Shopify order, from the store itself.
      --
      -- It used to be only the orders before 15 May 2026, with Vin eRetail and
      -- then Unicommerce owning everything after. That was right while they
      -- were the only live feeds; it stopped being right once backend/
      -- shopify-sync.js started reading Shopify directly.
      --
      -- Splitting by CHANNEL rather than by date is what makes this safe.
      -- Shopify holds every Shopify order and the other two hold the
      -- marketplaces, so no order can be in two branches and nothing needs a
      -- row-level match between 'Bunai483052' and '483052'.
      --
      -- It is also the end of the masking. Unicommerce returns '********' for
      -- the customer's name, phone and email on every Shopify order, so those
      -- 70 orders had no attributable customer at all; the same orders from
      -- Shopify carry the real ones.
      SELECT s.order_no, s.order_ref, s.order_date,
             CASE WHEN s.cancelled_at IS NOT NULL THEN 'Cancelled'
                  ELSE COALESCE(NULLIF(s.fulfillment, ''), s.status) END,
             'Shopify', s.order_amount, s.payment_method, s.customer_name,
             s.customer_phone, s.ship_city, s.ship_state, NULL, 'shopify'
        FROM sfy_orders s`, 'view ims_orders'],

  // Uniware has no quantity column: each saleOrderItem is one unit, so a
  // two-piece line is two rows. Hence the literal 1 — it is the honest
  // quantity, not a placeholder.
  // order_date is carried on the line, duplicated from its order, and it is
  // what makes this view usable at all now that it spans 580,000 rows.
  //
  // A UNION view is always materialised, so a date filter written against the
  // ORDER (`JOIN ims_orders o ... WHERE o.order_date >= ?`) cannot reach the
  // branches: MySQL builds the whole 580,000-row temporary table first and
  // filters afterwards. Top SKUs for the default 45-day window took 14.9
  // seconds that way. With the date on the line the filter pushes into each
  // branch and hits an index: 0.49 seconds, same answer.
  //
  // So date-filter the LINE, not its order. The join to ims_orders is still
  // right when a query needs the order's own columns — channel, city, status —
  // but never for the date alone.
  [`CREATE OR REPLACE VIEW ims_order_items AS
      SELECT it.order_id, vo.order_date, it.sku, it.sku_name, it.brand, it.status,
             it.order_qty, it.shipped_qty, it.cancelled_qty, it.return_qty,
             it.unit_price, it.discount_amt, it.tax_amount, 'vinculum' AS source
        FROM vin_order_items it
        JOIN vin_orders vo ON vo.order_id = it.order_id
       WHERE vo.channel_name NOT LIKE 'Shopify%'
         AND NOT EXISTS (
               SELECT 1 FROM vin_orders v JOIN uni_orders u
                 ON u.code = v.ext_order_no OR u.display_code = v.ext_order_no
                    OR u.code = v.order_id OR u.display_code = v.order_id
                WHERE v.order_id = it.order_id
                  -- Vin eRetail's IST against Unicommerce's UTC; see ims_orders.
                  AND v.order_date >= (SELECT MIN(order_date) + INTERVAL 330 MINUTE
                                         FROM uni_orders))
      UNION ALL
      SELECT it.order_code, uo.order_date + INTERVAL 330 MINUTE,
             it.sku, it.item_name, it.brand, it.status,
             1,
             CASE WHEN it.status IN ('DISPATCHED','DELIVERED','SHIPPED','COMPLETE') THEN 1 ELSE 0 END,
             CASE WHEN it.status = 'CANCELLED' THEN 1 ELSE 0 END,
             0,
             it.selling_price, it.discount, it.total_gst, 'unicommerce'
        FROM uni_order_items it
        JOIN uni_orders uo ON uo.code = it.order_code
       WHERE uo.channel NOT LIKE 'Shopify%'
      UNION ALL
      -- The history's lines, behind the same cutover as its orders, so the two
      -- views always describe the same set of orders.
      -- The size is put on the end of the SKU, as in Unicommerce: BUNA-IH-106 + variant "S" is BUNA-IH-106-S, the
      -- SKU the stock and the other channels use. A variant that is not a size (or none) leaves the SKU as it is.
      SELECT i.order_no, s.order_date,
             CASE WHEN i.sku IS NOT NULL AND i.sku <> ''
                       AND UPPER(REPLACE(TRIM(SUBSTRING_INDEX(i.variant_title, ' / ', 1)), ' ', ''))
                           IN ('XXS','XS','S','M','L','XL','XXL','XXXL','2XL','3XL','4XL','5XL','6XL','FREE','ONESIZE')
                  THEN CONCAT(i.sku, '-', UPPER(REPLACE(TRIM(SUBSTRING_INDEX(i.variant_title, ' / ', 1)), ' ', '')))
                  ELSE i.sku END,
             i.sku_name, NULL, i.status,
             i.order_qty,
             CASE WHEN i.status = 'cancelled' THEN 0 ELSE i.order_qty END,
             CASE WHEN i.status = 'cancelled' THEN i.order_qty ELSE 0 END,
             0,
             i.unit_price, i.discount_amt, NULL, 'shopify'
        FROM sfy_order_items i
        JOIN sfy_orders s ON s.order_no = i.order_no`,
   'view ims_order_items'],

  // ── Returns: a union as well, and for the same reason as orders ──
  // Both systems are producing returns at once and will be for weeks: orders
  // placed in Vin eRetail before 1 October are still coming back, while the
  // October orders in Unicommerce are only starting to. Reading one source
  // would mean the page quietly stops counting half of them.
  //
  // Vin eRetail's own return_type values are 'RTO' and 'Delivered Return', and
  // the page groups on exactly those, so Unicommerce's CIR is mapped across
  // rather than introducing a third label nothing counts.
  //
  // The dedup is narrow on purpose. Only the 1-3 October handover could put the
  // same order in both systems, so only a return whose order already has a Vin
  // eRetail return is dropped — and Vin eRetail wins, because its amount is
  // recorded rather than derived.
  [`CREATE OR REPLACE VIEW ims_returns AS
      SELECT v.return_no, v.return_type, v.status, v.return_date, v.return_amount,
             v.channel_name, v.eretail_order_no, v.order_no, v.customer_name,
             v.customer_phone, v.customer_city, v.customer_state, v.refund_status,
             v.tracking_no, v.return_tracking_no, v.invoice_no, v.return_location,
             v.total_lines, v.synced_at, 'vinculum' AS source
        FROM vin_returns v
      UNION ALL
      SELECT r.code,
             CASE WHEN r.return_type = 'RTO' THEN 'RTO' ELSE 'Delivered Return' END,
             -- UTC, like everything Uniware timestamps; see ims_orders.
             r.status, r.return_date + INTERVAL 330 MINUTE, r.return_amount,
             r.channel, r.order_code, r.order_code, r.customer_name,
             r.customer_phone, r.customer_city, r.customer_state, NULL,
             r.tracking_number, r.rto_tracking, r.invoice_code, r.facility,
             r.total_lines, r.synced_at, 'unicommerce'
        FROM uni_returns r
       WHERE NOT EXISTS (
               SELECT 1 FROM vin_returns vr
                 JOIN vin_orders vo ON vo.order_id = vr.eretail_order_no
                WHERE vo.ext_order_no = r.order_code OR vo.order_id = r.order_code)`,
   'view ims_returns'],

  // A Unicommerce return carries no money of its own — no amount on the header,
  // no price on the items, only GST fields that come back null. What it does
  // carry is saleOrderItemCode, which is uni_order_items' primary key, so the
  // price is read off the order line being sent back. Counted, not guessed.
  // Quantities are 1 because a Uniware return item, like an order item, is one
  // unit; several units of a SKU arrive as several rows.
  [`CREATE OR REPLACE VIEW ims_return_items AS
      SELECT i.return_no, i.line_no, i.sku, i.sku_name, i.brand, i.status,
             i.order_qty, i.return_qty, i.received_qty, i.unit_price, i.line_amount,
             i.discount_amt, i.tax_amount, i.taxable_amount, i.hsn_code,
             i.return_reason, 'vinculum' AS source
        FROM vin_return_items i
      UNION ALL
      SELECT ri.return_code, NULL, ri.sku, ri.item_name, oi.brand, ri.item_status,
             1, 1,
             CASE WHEN ri.item_status IN ('RECEIVED','PUTAWAY_DONE','QC_DONE') THEN 1 ELSE 0 END,
             oi.selling_price, oi.total_price,
             oi.discount, oi.total_gst, NULL, oi.hsn_code,
             ri.return_reason, 'unicommerce'
        FROM uni_return_items ri
        LEFT JOIN uni_order_items oi ON oi.code = ri.sale_order_item`,
   'view ims_return_items'],

  [`CREATE OR REPLACE VIEW ims_return_sync_log AS
      SELECT id, started_at, ended_at, returns_seen, ok FROM vin_return_sync_log
      UNION ALL
      SELECT id + 1000000, started_at, ended_at, returns_seen, ok
        FROM uni_return_sync_log`, 'view ims_return_sync_log'],

  // The Sales page asks "how fresh is this?". Orders came from Vin eRetail
  // until 1 October and from Unicommerce after, so the honest answer is
  // whichever of the two ran last. The id offset only keeps the two id spaces
  // from colliding; nothing reads it.
  // orders_new is NULL on the Vin eRetail side because that sync never counted
  // it and is no longer running. The page treats NULL as "not recorded" and
  // leaves the figure out rather than printing a zero it cannot stand behind.
  [`CREATE OR REPLACE VIEW ims_order_sync_log AS
      SELECT id, started_at, ended_at, orders_seen, NULL AS orders_new, ok
        FROM vin_order_sync_log
      UNION ALL
      SELECT id + 1000000, started_at, ended_at, orders_seen, orders_new, ok
        FROM uni_order_sync_log`, 'view ims_order_sync_log'],
];

module.exports = { TABLES, COLUMNS, WIDENINGS, INDEXES, BACKFILLS };
