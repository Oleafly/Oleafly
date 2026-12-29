use super::{repaired, Folder, Layout, Placement, Workspace, FIRST_WORKSPACE};
use std::collections::{HashMap, HashSet};

#[derive(Clone)]
struct Home {
    folder: String,
    workspace: String,
}

type FolderSpot = (String, Option<String>, String);

fn value_of(layout: &Layout) -> Result<serde_json::Value, String> {
    serde_json::to_value(Layout {
        revision: 0,
        origin: String::new(),
        ..layout.clone()
    })
    .map_err(|error| format!("could not encode the library layout: {error}"))
}

pub(crate) fn merged(base: &Layout, ours: &Layout, theirs: &Layout) -> Result<Layout, String> {
    let merged =
        crate::cloud::merge::merge3(Some(&value_of(base)?), &value_of(ours)?, &value_of(theirs)?);
    let layout = serde_json::from_value::<Layout>(merged)
        .map_err(|error| format!("could not merge the library layout: {error}"))?;
    Ok(Layout {
        revision: ours.revision,
        origin: ours.origin.clone(),
        ..repaired(layout)
    })
}

fn folded(name: &str) -> String {
    name.trim().to_lowercase()
}

fn join_workspace(next: &mut Layout, workspace: &Workspace, first: bool) -> String {
    let name = folded(&workspace.name);
    let known = next
        .workspaces
        .iter()
        .position(|other| other.id == workspace.id);
    if let Some(index) = known {
        let other = &mut next.workspaces[index];
        let same = workspace.id != FIRST_WORKSPACE
            || name.is_empty()
            || other.name.is_empty()
            || folded(&other.name) == name;
        if same {
            if other.name.is_empty() {
                other.name.clone_from(&workspace.name);
            }
            return other.id.clone();
        }
    }
    let same_name = next
        .workspaces
        .iter()
        .find(|other| !name.is_empty() && folded(&other.name) == name);
    if let Some(other) = same_name {
        return other.id.clone();
    }
    if first && name.is_empty() {
        return next.top().workspace;
    }
    let id = if known.is_some() {
        oleafly_core::ids::random_uuid()
    } else {
        workspace.id.clone()
    };
    next.workspaces.push(Workspace {
        id: id.clone(),
        name: workspace.name.clone(),
    });
    id
}

fn join_folders(
    next: &mut Layout,
    other: &Layout,
    workspaces: &HashMap<&str, String>,
) -> HashMap<String, String> {
    let known = next
        .folders
        .iter()
        .map(|folder| (folder.id.clone(), folder.workspace.clone()))
        .collect::<HashMap<_, _>>();
    let mut spots: HashMap<FolderSpot, String> = next
        .folders
        .iter()
        .rev()
        .map(|folder| {
            let spot = (
                folder.workspace.clone(),
                folder.parent.clone(),
                folded(&folder.name),
            );
            (spot, folder.id.clone())
        })
        .collect();
    let mut children: HashMap<Option<&str>, Vec<&Folder>> = HashMap::new();
    for folder in &other.folders {
        children
            .entry(folder.parent.as_deref())
            .or_default()
            .push(folder);
    }
    let mut ids = HashMap::new();
    let mut waiting = vec![(None, None::<Home>)];
    while let Some((from, home)) = waiting.pop() {
        let parent = home.as_ref().map(|home| home.folder.clone());
        for folder in children.remove(&from).unwrap_or_default() {
            let mut workspace = match &home {
                Some(home) => home.workspace.clone(),
                None => workspaces
                    .get(folder.workspace.as_str())
                    .cloned()
                    .unwrap_or_else(|| next.top().workspace),
            };
            let name = folded(&folder.name);
            let spot = (workspace.clone(), parent.clone(), name.clone());
            let id = if let Some(own) = known.get(&folder.id) {
                workspace.clone_from(own);
                folder.id.clone()
            } else if let Some(same) = (!name.is_empty()).then(|| spots.remove(&spot)).flatten() {
                same
            } else {
                next.folders.push(Folder {
                    workspace: workspace.clone(),
                    parent: parent.clone(),
                    ..folder.clone()
                });
                folder.id.clone()
            };
            ids.insert(folder.id.clone(), id.clone());
            let inside = Home {
                folder: id,
                workspace,
            };
            waiting.push((Some(folder.id.as_str()), Some(inside)));
        }
    }
    ids
}

pub(crate) fn joined<'a>(
    layout: &Layout,
    other: &'a Layout,
    other_projects: impl IntoIterator<Item = &'a str>,
) -> Layout {
    let mut next = layout.clone();
    let workspaces = other
        .workspaces
        .iter()
        .enumerate()
        .map(|(index, workspace)| {
            (
                workspace.id.as_str(),
                join_workspace(&mut next, workspace, index == 0),
            )
        })
        .collect::<HashMap<_, _>>();
    let folders = join_folders(&mut next, other, &workspaces);
    let top = next.top();
    let unplaced = other_projects
        .into_iter()
        .filter(|project| !other.projects.contains_key(*project));
    for project in other.projects.keys().map(String::as_str).chain(unplaced) {
        if next.projects.contains_key(project) {
            continue;
        }
        let place = other.place_of(project);
        let moved = Placement {
            workspace: workspaces
                .get(place.workspace.as_str())
                .cloned()
                .unwrap_or_else(|| top.workspace.clone()),
            folder: place
                .folder
                .and_then(|folder| folders.get(&folder).cloned()),
        };
        if moved != top {
            next.projects.insert(project.to_string(), moved);
        }
    }
    repaired(next)
}

pub(crate) fn narrowed(layout: &Layout) -> Layout {
    let parents = layout
        .folders
        .iter()
        .map(|folder| (folder.id.as_str(), folder.parent.as_deref()))
        .collect::<HashMap<_, _>>();
    let mut folders = HashSet::new();
    for place in layout.projects.values() {
        let mut next = place.folder.as_deref();
        while let Some(folder) = next.filter(|folder| folders.insert(*folder)) {
            next = parents.get(folder).copied().flatten();
        }
    }
    let used = layout
        .projects
        .values()
        .map(|place| place.workspace.as_str())
        .collect::<HashSet<_>>();
    Layout {
        workspaces: layout
            .workspaces
            .iter()
            .filter(|workspace| used.contains(workspace.id.as_str()))
            .cloned()
            .collect(),
        folders: layout
            .folders
            .iter()
            .filter(|folder| folders.contains(folder.id.as_str()))
            .cloned()
            .collect(),
        ..layout.clone()
    }
}
