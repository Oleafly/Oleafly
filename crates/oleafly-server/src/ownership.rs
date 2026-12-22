use oleafly_collab_protocol::admin::SecurityEventKind;
use oleafly_collab_protocol::frames::{MemberChange, MemberChangeKind, ServerFrame};
use oleafly_collab_protocol::ids::{AccountId, SharedProjectId};
use oleafly_collab_protocol::projects::{ProjectMember, ProjectRole, ProjectStatus};
use rusqlite::{params, Connection};
use serde_json::json;

use crate::config::AccountQuotas;
use crate::db::parse_id;
use crate::error::ServerError;
use crate::projects::{self, ProjectRow};
use crate::quotas::{self, Storage};
use crate::routes::projects::tell_members;
use crate::security_log::{self, NewSecurityEvent};
use crate::state::AppState;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hand {
    Owner,
    Admin,
}

pub struct Handover {
    pub to: AccountId,
    pub by: AccountId,
    pub hand: Hand,
    pub ip: Option<String>,
}

pub fn owners(conn: &Connection, project: &ProjectRow) -> Result<Vec<AccountId>, ServerError> {
    let mut statement = conn.prepare_cached(
        "SELECT account_id FROM project_former_owners WHERE project_id = ?1 AND account_id <> ?2 \
         ORDER BY ended_at, account_id",
    )?;
    let former = statement
        .query_map([project.id.to_string(), project.owner.to_string()], |row| {
            row.get::<_, String>(0)
        })?
        .collect::<Result<Vec<_>, _>>()?;
    std::iter::once(Ok(project.owner))
        .chain(former.iter().map(|account| parse_id(account)))
        .collect()
}

pub fn is_orphaned(conn: &Connection, project: &ProjectRow) -> Result<bool, ServerError> {
    Ok(project.status == ProjectStatus::Active
        && !projects::account_is_active(conn, project.owner)?)
}

pub fn candidates(
    conn: &Connection,
    project: &ProjectRow,
) -> Result<Vec<ProjectMember>, ServerError> {
    let mut found = projects::members(conn, project.id, false)?;
    found.retain(|member| {
        member.person.active && !member.person.guest && member.person.account_id != project.owner
    });
    Ok(found)
}

fn has_room(
    conn: &Connection,
    project: &ProjectRow,
    handover: &Handover,
    limits: &AccountQuotas,
) -> Result<bool, ServerError> {
    if let Some(most) = limits.projects {
        if quotas::owned_projects(conn, handover.to)? >= most {
            return Ok(false);
        }
    }
    let Some(storage) = Storage::for_upload(handover.to, handover.by, limits.storage_mb) else {
        return Ok(true);
    };
    let moving = quotas::project_bytes(conn, project.id)?;
    Ok(storage.refusal(conn, moving, 0)?.is_none())
}

pub fn transfer(
    conn: &Connection,
    project: &ProjectRow,
    handover: &Handover,
    limits: &AccountQuotas,
    now: i64,
) -> Result<(), ServerError> {
    if project.status != ProjectStatus::Active {
        return Err(ServerError::refused(
            "project_not_shared",
            "This project isn't shared right now, so its owner can't change.",
        ));
    }
    if handover.hand == Hand::Admin && !is_orphaned(conn, project)? {
        return Err(ServerError::refused(
            "owner_active",
            "This project's owner is active, so only they can transfer it.",
        ));
    }
    let member = projects::role_of(conn, project.id, handover.to)?.is_some();
    if !member || handover.to == project.owner || !projects::account_can_join(conn, handover.to)? {
        return Err(ServerError::refused(
            "new_owner_unavailable",
            "Choose an active person from this project who isn't a guest.",
        ));
    }
    if !has_room(conn, project, handover, limits)? {
        return Err(ServerError::refused(
            "new_owner_full",
            "That person already owns as many projects, or uses as much storage, as this server allows.",
        ));
    }
    let id = project.id.to_string();
    let (from, to) = (project.owner.to_string(), handover.to.to_string());
    conn.execute(
        "UPDATE projects SET owner_account = ?2 WHERE id = ?1",
        params![id, to],
    )?;
    conn.execute(
        "UPDATE project_grants SET role = 'editor', accepted_at = COALESCE(accepted_at, ?3) \
         WHERE project_id = ?1 AND account_id = ?2",
        params![id, from, now],
    )?;
    conn.execute(
        "UPDATE project_grants SET role = 'owner' WHERE project_id = ?1 AND account_id = ?2",
        params![id, to],
    )?;
    conn.execute(
        "INSERT INTO project_former_owners (project_id, account_id, ended_at) VALUES (?1, ?2, ?3) \
         ON CONFLICT (project_id, account_id) DO UPDATE SET ended_at = excluded.ended_at",
        params![id, from, now],
    )?;
    security_log::record(
        conn,
        now,
        NewSecurityEvent {
            actor: Some(handover.by),
            kind: SecurityEventKind::ProjectOwnerChanged,
            target: Some(to),
            ip: handover.ip.clone(),
            detail: json!({
                "project": id,
                "title": project.title,
                "from": from,
                "by_admin": handover.hand == Hand::Admin,
            }),
        },
    )?;
    Ok(())
}

pub async fn tell(state: &AppState, project: SharedProjectId, to: AccountId, by: AccountId) {
    let change = MemberChange {
        account_id: to,
        by,
        kind: MemberChangeKind::OwnerChanged,
    };
    state.rooms.notify_account(
        project,
        to,
        &ServerFrame::AccessChanged {
            project_id: project,
            role: Some(ProjectRole::Owner),
            change: Some(change),
            comments: None,
        },
    );
    tell_members(state, project, change).await;
}
